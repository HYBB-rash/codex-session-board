import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { statSync } from "node:fs";
import { createServer } from "node:net";
import { platformIssue } from "../../i18n/command/platform.js";
import { type LoopbackPeer, ownsLoopbackConnection } from "./connection-owner.js";
import { debugArguments } from "./host-integrity.js";
import { sharedListenerRejection } from "./mac-listener.js";
import { failedPeer, macNetworkSample, matchMacNetwork } from "./mac-network.js";
import { type OwnerRejection, type ReportRejection, refused } from "./proof.js";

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
    if (parsed[4] !== `${binary} ${debugArguments.join(" ")}`) return null;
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
        throw platformIssue("processes");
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
                fd: Number(/^([1-9]\d*)$/m.exec(file.split("\n", 1)[0] ?? "")?.[1]),
                type: /^t(.+)$/m.exec(file)?.[1],
                name: /^n(.+)$/m.exec(file)?.[1],
                state: /^TST=(.+)$/m.exec(file)?.[1],
            }));
        });
}

export function netstatAgrees(netstat: string, port: number) {
    const listening = netstat
        .split("\n")
        .map((line) => line.trim().split(/\s+/))
        .filter((columns) => columns[3]?.endsWith(`.${port}`) && columns[5] === "LISTEN");
    return (
        listening.length === 1 &&
        listening[0]?.[0] === "tcp4" &&
        listening[0][3] === `127.0.0.1.${port}`
    );
}

function listenerRejection(
    listeners: ReturnType<typeof socketFields>,
    pid: number,
    uid: number,
    port: number,
    build?: string,
): OwnerRejection | undefined {
    if (!listeners.length || listeners.length > 2) return "listener-count";
    if (listeners.some((s) => s.uid !== uid) || !listeners.some((s) => s.pid === pid))
        return "listener-owner";
    if (listeners.some((s) => s.type !== "IPv4" || s.name !== `127.0.0.1:${port}`))
        return "listener-address";
    if (listeners.length === 1) return;
    if (!build || !/^26\.1212\.21740:[a-f0-9]{64}$/.test(build)) return "listener-count";
    const master = listeners.find((s) => s.pid === pid);
    const second = listeners.find((s) => s.pid !== pid);
    if (
        !master ||
        !second ||
        !Number.isSafeInteger(second.pid) ||
        second.pid <= 0 ||
        !Number.isSafeInteger(master.fd) ||
        master.fd < 3 ||
        second.fd !== master.fd
    )
        return "listener-count";
    return sharedListenerRejection(pid, second.pid, master.fd, port);
}

export function macDescriptorsMatch(
    lsof: string,
    pid: number,
    uid: number,
    port: number,
    connected: boolean,
    clientPort?: number,
    report?: ReportRejection,
    build?: string,
) {
    const sockets = socketFields(lsof);
    const listeners = sockets.filter((socket) => socket.state === "LISTEN");
    const reason = listenerRejection(listeners, pid, uid, port, build);
    if (reason) return refused(report, reason);
    if (!connected) return true;
    const pairs: LoopbackPeer[] = [];
    for (const socket of sockets) {
        if (socket.state !== "ESTABLISHED" || socket.type !== "IPv4" || socket.uid !== uid)
            continue;
        const match = /^127\.0\.0\.1:(\d+)->127\.0\.0\.1:(\d+)$/.exec(socket.name ?? "");
        if (match)
            pairs.push({ pid: socket.pid, local: Number(match[1]), remote: Number(match[2]) });
    }
    const matches = ownsLoopbackConnection(pairs, pid, port, clientPort);
    if (!matches)
        report?.(
            "connection-owner",
            failedPeer(
                "lsof",
                pairs,
                pid,
                port,
                clientPort,
                listeners.find((l) => l.pid !== pid)?.pid,
            ),
        );
    return matches;
}

export function macSocketOwner(
    pid: number,
    port: number,
    connected: boolean,
    clientPort?: number,
    report?: ReportRejection,
    build?: string,
) {
    const uid = process.getuid?.();
    if (!uid) return false;
    const listing = networkListing();
    if (!matchMacNetwork(listing, pid, port, connected, clientPort)) {
        if (connected && matchMacNetwork(listing, pid, port, false))
            report?.(
                "connection-owner",
                failedPeer("nettop", macNetworkSample(listing)?.peers ?? [], pid, port, clientPort),
            );
        else report?.("listener-table");
        return false;
    }
    const netstat = query("/usr/sbin/netstat", ["-anW", "-p", "tcp"]).trim();
    if (netstat && !netstatAgrees(netstat, port)) {
        report?.("listener-table");
        return false;
    }
    const lsof = query("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-FpuftnT"]);
    return macDescriptorsMatch(lsof, pid, uid, port, connected, clientPort, report, build);
}

function networkListing() {
    return query("/usr/bin/nettop", ["-m", "tcp", "-n", "-L", "1", "-J", "state"]);
}

export async function requireMacNetworkEvidence() {
    const v4 = createServer((client) => client.destroy());
    const v6 = createServer((client) => client.destroy());
    try {
        v4.listen(0, "127.0.0.1");
        await once(v4, "listening", { signal: AbortSignal.timeout(2500) });
        const found = v4.address();
        if (found && typeof found === "object" && macSocketOwner(process.pid, found.port, false)) {
            const { port } = found;
            v6.listen({ host: "::1", port, ipv6Only: true });
            await once(v6, "listening", { signal: AbortSignal.timeout(2500) });
            const rows = macNetworkSample(networkListing())?.listeners.filter(
                (row) => row.port === port,
            );
            if (
                rows?.length === 2 &&
                rows.every((row) => row.pid === process.pid) &&
                rows.some((row) => row.family === "tcp4" && row.local === `127.0.0.1:${port}`) &&
                rows.some((row) => row.family === "tcp6" && row.local === `::1.${port}`)
            )
                return;
        }
    } finally {
        v6.close();
        v4.close();
    }
    throw platformIssue("tcpTable");
}
