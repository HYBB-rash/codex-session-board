import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { IN_PLACE_APP, IN_PLACE_ARCHIVE, IN_PLACE_ROOT } from "../constants.js";
import { needsSessionUpgrade } from "../release/manifest.js";
import { publishRelease } from "../release/store.js";
import { publishFile, syncPath } from "../system-files.js";
import { presentFile } from "./archive.js";
import { assertSystemPath } from "./target.js";
import { systemWatcherFiles, systemWatcherLinks } from "./watcher.js";

const control = path.join(IN_PLACE_ROOT, "control");
const stagedControl = path.join(IN_PLACE_ROOT, ".control-stage");
const node = "/usr/bin/node";
const watcher = systemWatcherFiles({
    node,
    cli: path.join(control, "dist/bin/codex-enhancer.js"),
    watch: path.dirname(path.join(IN_PLACE_APP, IN_PLACE_ARCHIVE)),
});

export function assertSystemRegistrationClear(): void {
    for (const file of [...watcher.keys(), ...systemWatcherLinks().keys()]) {
        if (fs.lstatSync(file, { throwIfNoEntry: false }))
            throw new Error(`已有同名的升级检查器登记：${file}`);
    }
}

export function needsControlUpgrade() {
    if (!fs.lstatSync(control, { throwIfNoEntry: false })) return true;
    assertSystemPath(control, true);
    return needsSessionUpgrade(control, "in-place");
}

export function installControl(packageRoot: string): void {
    if (!needsControlUpgrade()) return;
    const previous = fs.existsSync(control);
    if (previous && fs.readdirSync(control).sort().join() !== "dist,release.json")
        throw new Error("原地控制目录中有未知文件，请先核对");
    fs.rmSync(stagedControl, { recursive: true, force: true });
    fs.mkdirSync(stagedControl, { mode: 0o700 });
    const next = path.join(stagedControl, "next");
    try {
        publishRelease(packageRoot, path.join(stagedControl, "building"), next, "control");
        if (previous) execFileSync("/usr/bin/mv", ["--exchange", "--no-copy", "-T", next, control]);
        else fs.renameSync(next, control);
        syncPath(IN_PLACE_ROOT);
    } finally {
        fs.rmSync(stagedControl, { recursive: true, force: true });
    }
}

function hasOwnedUnit(file: string, contents: string, link: boolean): boolean {
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info) return false;
    const matches =
        info.uid === 0 &&
        (link
            ? info.isSymbolicLink() && fs.readlinkSync(file) === contents
            : info.isFile() && info.nlink === 1 && fs.readFileSync(file, "utf8") === contents);
    if (!matches) throw new Error(`升级检查登记已变化：${file}`);
    return true;
}

function registerWatcherEntry(file: string, contents: string, link: boolean) {
    const directory = path.dirname(file);
    fs.mkdirSync(directory, { recursive: true, mode: 0o755 });
    assertSystemPath(directory, true);
    if (link) {
        fs.symlinkSync(contents, file);
        return;
    }
    const next = `${file}.codex-enhancer-stage`;
    if (presentFile(next)) fs.unlinkSync(next);
    publishFile(next, file, contents, 0o644);
}

export function configureWatcher(enabled: boolean): void {
    for (const [file, contents] of [...watcher, ...systemWatcherLinks()]) {
        const link = !watcher.has(file);
        if (hasOwnedUnit(file, contents, link)) {
            if (!enabled) fs.unlinkSync(file);
        } else if (enabled) {
            registerWatcherEntry(file, contents, link);
        } else if (!link && presentFile(`${file}.codex-enhancer-stage`)) {
            fs.unlinkSync(`${file}.codex-enhancer-stage`);
        }
        if (fs.existsSync(path.dirname(file))) syncPath(path.dirname(file));
    }
}

const systemctlOptions = {
    encoding: "utf8" as const,
    env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
    timeout: 7000,
};

function userManager(entry: { uid?: unknown; user?: unknown }): {
    user: string;
    call: (...args: string[]) => void;
} | null {
    const { uid, user } = entry ?? {};
    if (
        typeof uid !== "number" ||
        !Number.isSafeInteger(uid) ||
        uid < 1 ||
        typeof user !== "string" ||
        !/^[\w.-]+$/.test(user)
    )
        return null;
    const runtime = `/run/user/${uid}`;
    const bus = path.join(runtime, "bus");
    const info = fs.lstatSync(bus, { throwIfNoEntry: false });
    if (!info?.isSocket() || info.uid !== uid) return null;
    const environment = [`XDG_RUNTIME_DIR=${runtime}`, `DBUS_SESSION_BUS_ADDRESS=unix:path=${bus}`];
    return {
        user,
        call: (...args) => {
            execFileSync(
                "/usr/bin/runuser",
                [
                    "-u",
                    user,
                    "--",
                    "/usr/bin/env",
                    ...environment,
                    "/usr/bin/systemctl",
                    "--user",
                    ...args,
                ],
                { ...systemctlOptions, stdio: ["ignore", "pipe", "pipe"] },
            );
        },
    };
}

export function reloadUserWatchers(enabled: boolean): string[] {
    const units = [...watcher.keys()].map((file) => path.basename(file));
    const pathUnit = units.find((unit) => unit.endsWith(".path"));
    if (!pathUnit) throw new Error("缺少路径检查单元");
    try {
        const result: unknown = JSON.parse(
            execFileSync("/usr/bin/loginctl", ["list-users", "--json=short"], {
                ...systemctlOptions,
                stdio: ["ignore", "pipe", "pipe"],
            }),
        );
        if (!Array.isArray(result)) throw new Error("loginctl 未返回用户列表");
        return result.flatMap((entry: { uid?: unknown; user?: unknown }) => {
            const manager = userManager(entry);
            if (!manager) return [];
            try {
                if (!enabled) manager.call("stop", ...units);
                manager.call("daemon-reload");
                if (enabled) manager.call("start", pathUnit);
                return [];
            } catch {
                return [
                    `用户 ${manager.user} 的升级检查器未即时${enabled ? "启动" : "停止"}，下次登录将读取当前登记`,
                ];
            }
        });
    } catch {
        return ["未能刷新已登录用户的升级检查器，下次登录将读取当前登记"];
    }
}
