import { spawnSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { sha256File } from "../file-hash.js";
import type { OwnerRejection } from "./proof.js";

export const listenerTool = join(__dirname, "mac-listener-arm64");
export const listenerDigest = "45995aa1d212f5ea413c4f7c4ece8a1ed59b1c5fc08144719df97006e918213f";

function protectedTool() {
    const uid = process.getuid?.();
    if (!uid || realpathSync.native(listenerTool) !== listenerTool) return false;
    for (let path = listenerTool; ; path = dirname(path)) {
        const info = lstatSync(path);
        if ((info.uid !== 0 && info.uid !== uid) || info.mode & 0o022) return false;
        if (path === listenerTool && (!info.isFile() || info.nlink !== 1 || info.mode & 0o6000))
            return false;
        if (dirname(path) === path) break;
    }
    return sha256File(listenerTool) === listenerDigest;
}

export function sharedListenerRejection(
    pid: number,
    child: number,
    fd: number,
    port: number,
): OwnerRejection | undefined {
    try {
        if (process.platform !== "darwin" || process.arch !== "arm64" || !protectedTool())
            return "listener-proof";
        const reply = spawnSync(listenerTool, [pid, child, fd, port].map(String), {
            env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL: "C" },
            stdio: ["ignore", "pipe", "ignore"],
            encoding: "utf8",
            timeout: 3000,
            maxBuffer: 256,
        });
        if (reply.error || reply.signal || !protectedTool()) return "listener-proof";
        switch (reply.status) {
            case 0:
                return reply.stdout === "shared-loopback-v1\n" ? undefined : "listener-proof";
            case 2:
            case 4:
            case 6:
                return "listener-owner";
            case 3:
            case 5:
                return "listener-object";
            default:
                return "listener-proof";
        }
    } catch {
        return "listener-proof";
    }
}
