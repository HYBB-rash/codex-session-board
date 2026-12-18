import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { officialApp, officialBinary } from "../official-rpm.js";
import { allowErrno } from "../system-files.js";
import { type LoopbackPeer, ownsLoopbackConnection } from "./connection-owner.js";

import { defaultDebugArguments } from "./host-integrity.js";
import type { OfficialLaunch } from "./launch.js";
import {
    instanceLock,
    linuxBuild,
    linuxCreated,
    linuxDataDir,
    linuxEnhancedId,
} from "./linux-host.js";

export function linuxProcess(pid: number) {
    const directory = `/proc/${pid}`;
    return allowErrno(
        () => {
            if (statSync(directory).uid !== process.getuid?.()) return undefined;
            const stat = readFileSync(`${directory}/stat`, "utf8");
            const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
            if (fields[0] === "Z" || !fields[19]) return undefined;
            return {
                created: fields[19],
                binary: readlinkSync(`${directory}/exe`),
                parent: Number(fields[1]),
                group: Number(fields[2]),
                args: readFileSync(`${directory}/cmdline`, "utf8").split(/[\0 ]+/),
            };
        },
        "ENOENT",
        "ESRCH",
        "EACCES",
        "EPERM",
    )?.value;
}

export function linuxDesktopProcesses(binary: string) {
    return readdirSync("/proc").flatMap((name) => {
        if (!/^\d+$/.test(name)) return [];
        const pid = Number(name);
        const running = linuxProcess(pid);
        return running &&
            [binary, `${binary} (deleted)`].includes(running.binary) &&
            !running.args.some((arg) => arg.startsWith("--type="))
            ? [{ pid, ...running }]
            : [];
    });
}

export function ownsLinuxLaunch(launch: OfficialLaunch): boolean {
    try {
        if (
            launch.binary !== officialBinary ||
            launch.appDir !== officialApp ||
            launch.dataDir !== linuxDataDir() ||
            launch.group !== launch.pid ||
            !launch.created ||
            !launch.build ||
            launch.build !== linuxBuild()
        )
            return false;
        const running = linuxProcess(launch.pid);
        if (
            !running ||
            running.binary !== officialBinary ||
            running.group !== launch.pid ||
            launch.created !== linuxCreated(running.created) ||
            !running.args.includes(`--class=${linuxEnhancedId}`) ||
            !defaultDebugArguments(running.args) ||
            !instanceLock(launch.dataDir, launch.pid)
        )
            return false;
        const mapped = statSync(`/proc/${launch.pid}/exe`, { bigint: true });
        const installed = statSync(officialBinary, { bigint: true });
        return mapped.dev === installed.dev && mapped.ino === installed.ino;
    } catch {
        return false;
    }
}

function listenerAddress(listing: string, port: number) {
    const rows = listing.trim().split("\n");
    if (rows.length !== 1) return false;
    const fields = rows[0]?.trim().split(/\s+/);
    return fields?.[0] === "LISTEN" && fields[3] === `127.0.0.1:${port}`;
}

export function linuxLoopbackOwner(
    listing: string,
    port: number,
    pid: number,
    isDirectChild: (owner: number) => boolean = () => false,
): boolean {
    if (!listenerAddress(listing, port)) return false;
    const owners = [...listing.matchAll(/\bpid=(\d+),fd=(\d+)\b/g)];
    const desktopFds = new Set(
        owners.filter(([, owner]) => Number(owner) === pid).map(([, , fd]) => fd),
    );
    return (
        desktopFds.size > 0 &&
        owners.every(
            ([, owner, fd]) =>
                Number(owner) === pid || (desktopFds.has(fd) && isDirectChild(Number(owner))),
        )
    );
}

function kernelSockets(mode: "-Hnltpe" | "-Hntpe", filter: string) {
    return execFileSync("/usr/bin/ss", [mode, filter], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 2000,
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
    }).trim();
}

function socketInode(row: string) {
    return /\bino:(\d+)\b/.exec(row)?.[1];
}

function sharedDescriptor(owner: number, pid: number, link: string | undefined, inode: string) {
    if (link !== undefined && link !== `socket:[${inode}]`) return;
    const running = linuxProcess(owner);
    if (!running)
        return allowErrno(() => statSync(`/proc/${owner}`), "ENOENT", "ESRCH")
            ? undefined
            : "expired";
    return running.parent === pid ? (link ? "valid" : "expired") : undefined;
}

function descriptor(owner: string, fd: string) {
    return allowErrno(() => readlinkSync(`/proc/${owner}/fd/${fd}`), "ENOENT", "ESRCH")?.value;
}

function checkHolder(match: RegExpMatchArray, pid: number, inode: string, original: string) {
    const [, owner, fd] = match;
    if (!owner || !fd) return;
    const link = descriptor(owner, fd);
    if (Number(owner) === pid) return link === `socket:[${inode}]` ? "principal" : undefined;
    if (fd !== original) return;
    return sharedDescriptor(Number(owner), pid, link, inode);
}

function socketSample(row: string, pid: number, inode = socketInode(row)) {
    if (!inode || inode === "0") return;
    const holders = [...row.matchAll(/\bpid=(\d+),fd=(\d+)\b/g)];
    const original = holders.find(([, owner]) => Number(owner) === pid)?.[2];
    if (!original) return;
    let torn = false;
    const children = new Set<number>();
    for (const holder of holders) {
        const state = checkHolder(holder, pid, inode, original);
        if (!state) return;
        if (state === "expired") torn = true;
        if (state === "valid") children.add(Number(holder[1]));
    }
    return { identity: `${inode}:${original}`, torn, children };
}

function listenerSample(port: number, pid: number) {
    const listing = kernelSockets("-Hnltpe", `sport = :${port}`);
    if (!listenerAddress(listing, port)) return;
    const socket = socketSample(listing, pid);
    if (!socket || socket.torn) return socket;
    return linuxLoopbackOwner(listing, port, pid, (owner) => socket.children.has(owner))
        ? socket
        : undefined;
}

export function linuxOwnsPort(port: number, pid: number): boolean {
    try {
        const first = listenerSample(port, pid);
        if (!first) return false;
        if (!first.torn) return true;
        const current = listenerSample(port, pid);
        return !!current && !current.torn && current.identity === first.identity;
    } catch {
        return false;
    }
}

function socketFilter(port: number) {
    return `( sport = :${port} or dport = :${port} )`;
}

function* establishedSockets(pid: number, port: number, recheck?: ReadonlySet<number>) {
    const scope = recheck ? ` and ( ${Array.from(recheck, socketFilter).join(" or ")} )` : "";
    const rows = kernelSockets("-Hntpe", socketFilter(port) + scope);
    for (const row of rows.split("\n")) {
        const match = /^ESTAB\s+\d+\s+\d+\s+127\.0\.0\.1:(\d+)\s+127\.0\.0\.1:(\d+)\s/.exec(row);
        if (!match) continue;
        const local = Number(match[1]);
        const remote = Number(match[2]);
        if (remote === port && !row.includes(`pid=${process.pid},`)) continue;
        yield { row, local, remote, pid: local === port ? pid : process.pid };
    }
}

function discoveryOnly(row: string, peer: LoopbackPeer, port: number, clientPort?: number) {
    return (
        clientPort &&
        peer.local === port &&
        peer.remote !== clientPort &&
        [...row.matchAll(/\bpid=(\d+)/g)].every(([, holder]) => Number(holder) === peer.pid)
    );
}

type SocketPeer = LoopbackPeer & { inode: string; identity: string; torn: boolean };

function paired(peers: SocketPeer[], pid: number, port: number, clientPort?: number) {
    if (!ownsLoopbackConnection(peers, pid, port, clientPort)) return;
    const clients = peers.filter(({ local }) => local === clientPort);
    if (clients.length > 1) return;
    const server = peers.find(({ remote }) => remote === clientPort);
    return { client: clients[0]?.identity, server: server?.identity };
}

function sampledPeer(
    { row, ...peer }: LoopbackPeer & { row: string },
    port: number,
    clientPort?: number,
) {
    const inode = socketInode(row);
    if (!inode) return;
    const socket = socketSample(row, peer.pid, inode);
    if (socket) {
        const { identity, torn } = socket;
        if (torn && (peer.local !== port || !clientPort)) return;
        return { verified: { ...peer, inode, identity, torn } };
    }
    if (!discoveryOnly(row, peer, port, clientPort)) return;
    return { uncertain: row.includes("pid=") ? null : inode };
}

function connectionSample(
    pid: number,
    port: number,
    clientPort?: number,
    recheck?: ReadonlySet<number>,
) {
    const peers: SocketPeer[] = [];
    const uncertain = new Map<number, string | null>();
    for (const item of establishedSockets(pid, port, recheck)) {
        const proof = sampledPeer(item, port, clientPort);
        if (!proof) return;
        if (proof.verified) {
            if (recheck && proof.verified.torn) return;
            peers.push(proof.verified);
        } else uncertain.set(item.remote, proof.uncertain);
    }
    const identity = paired(peers, pid, port, clientPort);
    if (identity) return { peers, uncertain, ...identity };
    return undefined;
}

export function linuxConnectionOwner(pid: number, port: number, clientPort?: number): boolean {
    try {
        const first = connectionSample(pid, port, clientPort);
        if (!first) return false;
        const torn = first.peers.filter((peer) => peer.torn);
        if (!first.uncertain.size && !torn.length) return true;
        if (!first.client || !first.server) return false;
        const observed = new Set(first.uncertain.keys());
        for (const { local, remote } of first.peers) observed.add(local === port ? remote : local);
        const current = connectionSample(pid, port, clientPort, observed);
        return Boolean(
            current &&
                !current.uncertain.size &&
                current.client === first.client &&
                current.server === first.server &&
                torn.every((peer) =>
                    current.peers.some(
                        (item) =>
                            item.local === port &&
                            item.remote === peer.remote &&
                            item.identity === peer.identity,
                    ),
                ) &&
                current.peers.every(({ local, remote, inode }) => {
                    const expected = first.uncertain.get(remote);
                    return local !== port || expected === undefined || expected === inode;
                }),
        );
    } catch {
        return false;
    }
}
