import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { linuxText } from "../../i18n/command/linux.js";
import { isSha256, sha256File } from "../file-hash.js";
import { controlRoot } from "./control.js";
import { officialEnvironment } from "./host-integrity.js";
import { linuxProcess } from "./linux-process.js";

function privateDirectory(path: string, uid: number) {
    const info = lstatSync(path);
    return (
        info.isDirectory() &&
        info.uid === uid &&
        !(info.mode & 0o077) &&
        realpathSync.native(path) === path
    );
}

function socketOwner(target: string) {
    const listing = execFileSync("/usr/bin/ss", ["-Hxlpn"], {
        encoding: "utf8",
        timeout: 2000,
        env: { LC_ALL: "C", PATH: "/usr/bin:/bin" },
    });
    const rows = listing
        .split("\n")
        .map((row) => row.trim().split(/\s+/))
        .filter((fields) => fields[4] === target);
    const [row] = rows;
    if (rows.length !== 1 || !row || row[0] !== "u_str" || row[1] !== "LISTEN") return;
    const match = /^users:\(\("[^"]+",pid=(\d+),fd=(\d+)\)\)$/.exec(row.slice(8).join(" "));
    if (!match || readlinkSync(`/proc/${match[1]}/fd/${match[2]}`) !== `socket:[${row[5]}]`) return;
    const pid = Number(match[1]);
    const running = linuxProcess(pid);
    return running && { pid, created: running.created };
}

export function verifiedDaemonSocket(control: string, directory: string, pin: string) {
    const { uid } = userInfo();
    if (![control, directory, dirname(pin)].every((path) => privateDirectory(path, uid))) return;
    const file = lstatSync(pin);
    if (!file.isFile() || file.uid !== uid || file.mode & 0o077 || file.size > 65) return;
    const digest = readFileSync(pin, "utf8").trim();
    if (!isSha256(digest)) return;
    const link = join(control, "app-server-control.sock");
    const target = readlinkSync(link);
    if (
        dirname(target) !== directory ||
        !isSha256(basename(target)) ||
        realpathSync.native(link) !== target
    )
        return;
    const info = lstatSync(target);
    if (!info.isSocket() || info.uid !== uid || info.mode & 0o077) return;
    const owner = socketOwner(target);
    if (!owner || sha256File(`/proc/${owner.pid}/exe`) !== digest) return;
    const now = socketOwner(target);
    if (
        now?.pid !== owner.pid ||
        now.created !== owner.created ||
        readlinkSync(link) !== target ||
        lstatSync(target).ino !== info.ino
    )
        return;
    return target;
}

export function daemonEnvironment() {
    const { uid, homedir } = userInfo();
    try {
        const socket = verifiedDaemonSocket(
            join(homedir, ".codex/app-server-control"),
            `/tmp/codex-daemon-${uid}`,
            join(controlRoot(), "local-daemon.sha256"),
        );
        if (socket) return { CODEX_APP_SERVER_WS_URL: `ws+unix://localhost${socket}:/rpc` };
    } catch {
        return fallback();
    }
    return fallback();
}

function fallback() {
    spawnSync("/usr/bin/notify-send", [linuxText("daemon"), linuxText("fallback")], {
        timeout: 2000,
        env: officialEnvironment(),
    });
    return {};
}
