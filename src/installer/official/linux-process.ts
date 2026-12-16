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

export function linuxLoopbackOwner(
    listing: string,
    port: number,
    pid: number,
    isDirectChild: (owner: number) => boolean = () => false,
): boolean {
    const rows = listing.trim().split("\n");
    if (rows.length !== 1) return false;
    const fields = rows[0]?.trim().split(/\s+/);
    if (fields?.[0] !== "LISTEN" || fields[3] !== `127.0.0.1:${port}`) return false;
    const owners = [...(rows[0] ?? "").matchAll(/\bpid=(\d+),fd=(\d+)\b/g)];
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

function verifiedSocket(row: string, pid: number, inode = socketInode(row)) {
    if (!inode || inode === "0") return false;
    let owned = false;
    for (const [, owner, fd] of row.matchAll(/\bpid=(\d+),fd=(\d+)\b/g)) {
        if (readlinkSync(`/proc/${owner}/fd/${fd}`) !== `socket:[${inode}]`) return false;
        if (Number(owner) === pid) owned = true;
        else if (linuxProcess(Number(owner))?.parent !== pid) return false;
    }
    return owned;
}

export function linuxOwnsPort(port: number, pid: number): boolean {
    try {
        const listing = kernelSockets("-Hnltpe", `sport = :${port}`);
        return (
            linuxLoopbackOwner(
                listing,
                port,
                pid,
                (owner) => linuxProcess(owner)?.parent === pid,
            ) && verifiedSocket(listing, pid)
        );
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

function connectionSample(
    pid: number,
    port: number,
    clientPort?: number,
    recheck?: ReadonlySet<number>,
) {
    const peers: (LoopbackPeer & { inode: string })[] = [];
    const uncertain = new Map<number, string | null>();
    for (const { row, ...peer } of establishedSockets(pid, port, recheck)) {
        const inode = socketInode(row);
        if (!inode) return;
        if (allowErrno(() => verifiedSocket(row, peer.pid, inode), "ENOENT")?.value) {
            peers.push({ ...peer, inode });
            continue;
        }
        if (
            !clientPort ||
            peer.local !== port ||
            peer.remote === clientPort ||
            [...row.matchAll(/\bpid=(\d+)/g)].some(([, holder]) => Number(holder) !== pid)
        )
            return;
        uncertain.set(peer.remote, row.includes("pid=") ? null : inode);
    }
    if (!ownsLoopbackConnection(peers, pid, port, clientPort)) return;
    const clients = peers.filter(({ local }) => local === clientPort);
    if (clients.length > 1) return;
    const server = peers.find(({ remote }) => remote === clientPort);
    return { peers, uncertain, client: clients[0]?.inode, server: server?.inode };
}

export function linuxConnectionOwner(pid: number, port: number, clientPort?: number): boolean {
    try {
        const first = connectionSample(pid, port, clientPort);
        if (!first) return false;
        if (!first.uncertain.size) return true;
        if (!first.client || !first.server) return false;
        const observed = new Set(first.uncertain.keys());
        for (const { local, remote } of first.peers) observed.add(local === port ? remote : local);
        const current = connectionSample(pid, port, clientPort, observed);
        return Boolean(
            current &&
                !current.uncertain.size &&
                current.client === first.client &&
                current.server === first.server &&
                current.peers.every(({ local, remote, inode }) => {
                    const expected = first.uncertain.get(remote);
                    return local !== port || expected === undefined || expected === inode;
                }),
        );
    } catch {
        return false;
    }
}
