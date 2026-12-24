import { lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { controlIssue, controlText } from "../../i18n/command/control.js";
import { sha256 } from "../file-hash.js";
import { atomicWrite } from "../system-files.js";
import { environmentProxyEnabled } from "./host-integrity.js";

export function controlRoot() {
    return join(userInfo().homedir, ".codex-enhancer", "official-window");
}

function privatePath(path: string, directory: boolean) {
    const info = lstatSync(path);
    if (
        (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1) ||
        realpathSync.native(path) !== path ||
        (process.platform !== "win32" && (info.uid !== process.getuid?.() || info.mode & 0o022))
    )
        throw controlIssue("unsafe");
}

function ensureControl(root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    privatePath(root, true);
}

export async function exclusiveControl<T>(
    name: "start" | "controller" | "installation",
    run: () => Promise<T>,
    root = controlRoot(),
) {
    ensureControl(root);
    const file = join(root, `${name}.lock.sqlite`);
    if (lstatSync(file, { throwIfNoEntry: false })) privatePath(file, false);
    const db = new DatabaseSync(file, { allowExtension: false });
    try {
        privatePath(file, false);
        try {
            db.exec("BEGIN IMMEDIATE");
        } catch {
            throw controlIssue("busy");
        }
        return await run();
    } finally {
        db.close();
    }
}

function disclosureId() {
    const user = userInfo();
    return sha256(
        JSON.stringify(["loopback-without-client-auth-v1", hostname(), user.uid, user.homedir]),
    );
}

export function acknowledgeLocalDebug(allowed: boolean, root = controlRoot()) {
    ensureControl(root);
    atomicWrite(join(root, "local-debug.json"), { consent: allowed ? disclosureId() : null });
    return {
        allowed,
        warning: controlText("warning"),
    };
}

export function hasLocalDebugConsent(root = controlRoot()) {
    if (environmentProxyEnabled()) throw controlIssue("proxy");
    try {
        privatePath(root, true);
        const file = join(root, "local-debug.json");
        privatePath(file, false);
        return JSON.parse(readFileSync(file, "utf8"))?.consent === disclosureId();
    } catch {
        return false;
    }
}

export function requireTrustedDevice(root = controlRoot()) {
    if (hasLocalDebugConsent(root)) return;
    throw controlIssue("consent");
}

export function requireIsolatedState(directory: string) {
    const root = dirname(directory);
    for (const legacy of [
        "session-board",
        "install.json",
        ".mac-copy",
        "official",
        "test-app",
        "Codex Enhancer.app",
    ]) {
        if (lstatSync(join(root, legacy), { throwIfNoEntry: false })) throw controlIssue("legacy");
    }
    for (const folder of [
        root,
        directory,
        join(directory, "official"),
        join(directory, "session-board"),
    ]) {
        if (lstatSync(folder, { throwIfNoEntry: false })) privatePath(folder, true);
    }
}
