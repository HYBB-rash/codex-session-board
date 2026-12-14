import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { statSync } from "node:fs";
import { createServer } from "node:net";
import { type LoopbackPeer, ownsLoopbackConnection } from "./connection-owner.js";
import { defaultDebugArguments } from "./host-integrity.js";

function query(file: string, args: string[]) {
    return execFileSync(file, args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL: "C" },
        timeout: 3000,
        maxBuffer: 8 * 1024 * 1024,
    });
}

export function macProcessStart(row: string, binary: string, pid: number, uid: number) {
    const parsed = /^\s*(\d+)\s+(\d+)\s+(\w+\s+\w+\s+\d+\s+\d+:\d+:\d+\s+\d{4})\s+(.+)$/.exec(
        row.trim(),
    );
    if (!parsed || Number(parsed[1]) !== uid || Number(parsed[2]) !== pid) return null;
    const command = parsed[4];
    if (
        !command?.startsWith(`${binary} `) ||
        !defaultDebugArguments(command.slice(binary.length).trim().split(/\s+/))
    )
        return null;
    return parsed[3] ?? null;
}

export function mappedExecutable(output: string, binary: string, inode: string) {
    return output
        .split(/^f/m)
        .slice(1)
        .some((record) => {
            const fields = record.split("\n");
            return fields.includes(`i${inode}`) && fields.includes(`n${binary}`);
        });
}

export function macCreated(pid: number, binary: string) {
    const uid = process.getuid?.();
    if (!uid || !Number.isSafeInteger(pid) || pid <= 0) return null;
    const row = query("/bin/ps", ["-ww", "-p", String(pid), "-o", "uid=,pgid=,lstart=,command="]);
    const created = macProcessStart(row, binary, pid, uid);
    if (!created) return null;
    const mapping = query("/usr/sbin/lsof", ["-nP", "-a", "-p", String(pid), "-d", "txt", "-Ffin"]);
    const inode = statSync(binary, { bigint: true }).ino.toString();
    return mappedExecutable(mapping, binary, inode) ? created : null;
}

export function macHasDesktop(exceptPid?: number) {
    const listing = query("/bin/ps", ["-axww", "-o", "pid=,comm="]);
    const rows = listing.split("\n");
    if (!rows.some((row) => row.trimStart().startsWith(`${process.pid} `)))
        throw new Error("无法核实 macOS 进程列表。");
    return rows.some((row) => {
        const [, pid, command] = /^\s*(\d+)\s+(.+)$/.exec(row) ?? [];
        return (
            command &&
            Number(pid) !== exceptPid &&
            /(?:^|\.app\/Contents\/MacOS\/)(?:ChatGPT|Codex)$/.test(command)
        );
    });
}

function socketFields(listing: string) {
    return listing
        .split(/^p/m)
        .slice(1)
        .flatMap((block) => {
            const [owner, ...files] = block.split(/^f/m);
            const pid = Number(owner?.split("\n")[0]);
            const uid = Number(/^u(\d+)$/m.exec(owner ?? "")?.[1]);
            return files.map((file) => ({
                pid,
                uid,
                type: /^t(.+)$/m.exec(file)?.[1],
                name: /^n(.+)$/m.exec(file)?.[1],
                state: /^TST=(.+)$/m.exec(file)?.[1],
            }));
        });
}

export function macLoopbackOwner(
    netstat: string,
    lsof: string,
    pid: number,
    uid: number,
    port: number,
    connected: boolean,
    clientPort?: number,
) {
    const listening = netstat
        .split("\n")
        .map((line) => line.trim().split(/\s+/))
        .filter((columns) => columns[3]?.endsWith(`.${port}`) && columns[5] === "LISTEN");
    if (
        listening.length !== 1 ||
        listening[0]?.[0] !== "tcp4" ||
        listening[0][3] !== `127.0.0.1.${port}`
    )
        return false;
    const sockets = socketFields(lsof);
    const listeners = sockets.filter((socket) => socket.state === "LISTEN");
    const [listener] = listeners;
    if (
        listeners.length !== 1 ||
        listener?.pid !== pid ||
        listener.uid !== uid ||
        listener.type !== "IPv4" ||
        listener.name !== `127.0.0.1:${port}`
    )
        return false;
    if (!connected) return true;
    const pairs: LoopbackPeer[] = [];
    for (const socket of sockets) {
        if (socket.state !== "ESTABLISHED" || socket.type !== "IPv4" || socket.uid !== uid)
            continue;
        const match = /^127\.0\.0\.1:(\d+)->127\.0\.0\.1:(\d+)$/.exec(socket.name ?? "");
        if (match)
            pairs.push({ pid: socket.pid, local: Number(match[1]), remote: Number(match[2]) });
    }
    return ownsLoopbackConnection(pairs, pid, port, clientPort);
}

export function macSocketOwner(pid: number, port: number, connected: boolean, clientPort?: number) {
    const uid = process.getuid?.();
    if (!uid) return false;
    const netstat =
        query("/usr/sbin/netstat", ["-anW", "-p", "tcp"]).trim() ||
        query("/usr/sbin/netstat", ["-anW"]);
    const lsof = query("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-FpuftnT"]);
    return macLoopbackOwner(netstat, lsof, pid, uid, port, connected, clientPort);
}

export async function requireMacNetworkEvidence() {
    const test = createServer((client) => client.destroy());
    try {
        test.listen(0, "127.0.0.1");
        await once(test, "listening", { signal: AbortSignal.timeout(2500) });
        const found = test.address();
        if (found && typeof found === "object" && macSocketOwner(process.pid, found.port, false))
            return;
    } finally {
        test.close();
    }
    throw new Error("无法核实系统 TCP 监听表，未开启调试。请从官方图标启动。");
}
