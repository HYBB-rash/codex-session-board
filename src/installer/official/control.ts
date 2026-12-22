import { lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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
        throw new Error("增强启动器控制目录、权限或文件类型异常。");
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
            throw new Error("其他增强入口正在处理本次操作，请稍后重试。");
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
        warning: "仅限可信个人设备。本机其他进程也可能访问调试端口，完全退出官方应用才会关闭端口。",
    };
}

export function hasLocalDebugConsent(root = controlRoot()) {
    if (environmentProxyEnabled()) throw new Error("无法保证本机连接直连，请从官方入口启动。");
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
    throw new Error(
        "本机调试端口无客户端认证，其他本机进程也可能访问。共用或不可信设备请使用官方入口。仅在确认可信个人环境并了解风险后运行 official trust-local。",
    );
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
        if (lstatSync(join(root, legacy), { throwIfNoEntry: false }))
            throw new Error(
                "存在旧安装或旧写入端，请先保全原目录并使用独立恢复工具核对。增强未启动。",
            );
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
