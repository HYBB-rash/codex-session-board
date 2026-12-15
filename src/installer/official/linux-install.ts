import {
    linkSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmdirSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { inPlaceStatus } from "../in-place/index.js";
import { requireCompatibleRpm } from "../in-place/target.js";
import { officialBinary } from "../official-rpm.js";
import { verifyRelease } from "../release/manifest.js";
import { releasePointer, selectRelease } from "../release/store.js";
import { evaluate, withOfficialAttachment } from "./attach.js";
import { exclusiveControl, requireIsolatedState, requireTrustedDevice } from "./control.js";
import { linuxEnhancedId } from "./linux-launch.js";
import { linuxDesktopProcesses } from "./linux-process.js";

const { XDG_DATA_HOME: xdg } = process.env;
const data = xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local/share");
export const linuxOfficialRoot = join(data, "codex-enhancer", "official");
const applications = join(data, "applications");
const marker = "X-CodexEnhancer-Managed=true";

function desktopArgument(value: string): string {
    if ([...value].some((character) => character.charCodeAt(0) < 32))
        throw new Error("启动器路径包含控制字符");
    const escaped = value.replaceAll("%", "%%").replace(/["`$\\]/g, "\\$&");
    return `"${escaped.replaceAll("\\", "\\\\")}"`;
}

const state = join(linuxOfficialRoot, "state");
const store = join(state, "releases");
const enhanced = join(applications, `${linuxEnhancedId}.desktop`);

function entry(id: string) {
    const cli = join(store, id, "dist", "bin", "codex-enhancer.js");
    const command = `${desktopArgument(process.execPath)} ${desktopArgument(cli)} official desktop`;
    return `[Desktop Entry]\n${marker}\nType=Application\nName=Codex 增强版\nExec=${command} start\nIcon=applications-development\nTerminal=false\nStartupNotify=true\nStartupWMClass=${linuxEnhancedId}\nCategories=Development;\n`;
}

function ownedEntry(file = enhanced) {
    const info = lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (!info) return null;
    if (
        info.isFile() &&
        info.nlink === 1n &&
        info.uid === BigInt(process.getuid?.() ?? -1) &&
        realpathSync.native(file) === file
    ) {
        const contents = readFileSync(file, "utf8");
        const id = /\/releases\/([a-f0-9]{64})\/dist\/bin\/codex-enhancer\.js/.exec(contents)?.[1];
        if (id && contents === entry(id)) return { id, dev: info.dev, ino: info.ino };
    }
    throw new Error(`已有自定义或旧版桌面入口，已保留：${enhanced}`);
}

function replaceOwned(
    current: NonNullable<ReturnType<typeof ownedEntry>>,
    previous: string,
    publish: () => void,
) {
    renameSync(enhanced, previous);
    try {
        const moved = ownedEntry(previous);
        if (moved?.id !== current.id || moved.dev !== current.dev || moved.ino !== current.ino)
            throw new Error("桌面入口已换主，已保留原文件。");
        publish();
    } catch (error) {
        try {
            linkSync(previous, enhanced);
        } catch (cause) {
            throw new Error(`桌面入口冲突，已保留两端，请核对 ${enhanced} 和 ${previous}`, {
                cause,
            });
        }
        unlinkSync(previous);
        throw error;
    }
    unlinkSync(previous);
}

function publishEntry(id: string | null) {
    const current = ownedEntry();
    if ((current?.id ?? null) === id) return;
    const stage = mkdtempSync(join(applications, ".codex-enhancer-"));
    const previous = join(stage, "previous");
    const next = join(stage, "next");
    const publish = () => {
        if (id) linkSync(next, enhanced);
    };
    try {
        if (id) writeFileSync(next, entry(id), { flag: "wx", mode: 0o644, flush: true });
        if (current) replaceOwned(current, previous, publish);
        else publish();
    } finally {
        if (id && lstatSync(next, { throwIfNoEntry: false })) unlinkSync(next);
        if (!lstatSync(previous, { throwIfNoEntry: false })) rmdirSync(stage);
    }
}

function requireEnhancedExit() {
    if (
        linuxDesktopProcesses(officialBinary).some(({ args }) =>
            args.includes(`--class=${linuxEnhancedId}`),
        )
    )
        throw new Error("请先保存输入并完全退出 Codex 增强版。");
}

function requireRuntime(candidate: string) {
    requireIsolatedState(join(state, "window-v2"));
    if (inPlaceStatus().kind !== "not-installed")
        throw new Error("旧安装状态待核对，请使用独立恢复工具。");
    requireCompatibleRpm();
    verifyRelease(candidate, "linux-official");
}

export function installLinuxLauncher(candidate: string) {
    requireEnhancedExit();
    ownedEntry();
    requireRuntime(candidate);
    mkdirSync(applications, { recursive: true });
    mkdirSync(store, { recursive: true, mode: 0o700 });
    if (realpathSync.native(store) !== store || realpathSync.native(applications) !== applications)
        throw new Error("安装路径存在重定向");
    selectRelease(candidate, store);
    const selected = releasePointer(store);
    if (!selected) throw new Error("找不到已安装的运行时");
    verifyRelease(join(store, selected.current), "linux-official", selected.current);
    publishEntry(selected.current);
    return { path: enhanced };
}

const receiptDirectory = join(state, "window-v2", "official");
function stoppedRuntime() {
    const [host, ...others] = linuxDesktopProcesses(officialBinary);
    const entry = ownedEntry();
    const active = releasePointer(store);
    if (
        !host ||
        others.length ||
        !host.args.includes(`--class=${linuxEnhancedId}`) ||
        !entry ||
        !active ||
        realpathSync.native(store) !== store ||
        lstatSync(join(receiptDirectory, "board.json"), { throwIfNoEntry: false }) ||
        lstatSync(join(receiptDirectory, "stop-request.json"), { throwIfNoEntry: false })
    )
        throw new Error("请先停止已登记窗口的增强控制器，并保留原增强入口。");
    for (const id of new Set([entry.id, active.current]))
        verifyRelease(join(store, id), "linux-official", id);
    return { pid: host.pid, entry, active };
}

async function switchStoppedRuntime(candidate: string) {
    requireTrustedDevice();
    requireRuntime(candidate);
    const before = stoppedRuntime();
    return withOfficialAttachment(
        before.pid,
        async ({ connection, current }) => {
            const { requireVacantWindow } = await import("./board.js");
            await requireVacantWindow(connection);
            const retired = await evaluate<boolean>(
                connection,
                "window.__officialBridgeInstalled === false && !window.__officialBridgeStop && !window.__officialBridgeHost",
            );
            requireTrustedDevice();
            requireIsolatedState(join(state, "window-v2"));
            const after = stoppedRuntime();
            if (
                retired !== true ||
                after.pid !== before.pid ||
                after.entry.ino !== before.entry.ino ||
                after.entry.dev !== before.entry.dev ||
                after.entry.id !== before.entry.id ||
                after.active.current !== before.active.current ||
                after.active.previous !== before.active.previous ||
                !current()
            )
                throw new Error("未能确认原窗口已完整退出增强，已保留原版本。");
            return selectRelease(candidate, store).version;
        },
        undefined,
        receiptDirectory,
    );
}

export function updateStoppedLinuxRuntime(candidate: string) {
    return exclusiveControl("start", () =>
        exclusiveControl("controller", () => switchStoppedRuntime(candidate)),
    );
}

export function uninstallLinuxLauncher(): void {
    requireEnhancedExit();
    publishEntry(null);
}
