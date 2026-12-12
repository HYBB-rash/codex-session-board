import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { officialBinary } from "../official-rpm.js";
import { allowErrno } from "../system-files.js";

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

export function ownsLinuxLaunch(launch: {
    pid: number;
    binary: string;
    created?: string;
    group?: number;
}): boolean {
    if (launch.binary !== officialBinary) return false;
    const running = linuxProcess(launch.pid);
    return Boolean(
        launch.created &&
            launch.group &&
            running?.created === launch.created &&
            running.binary === launch.binary &&
            running.group === launch.group,
    );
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

export function linuxOwnsPort(port: number, pid: number): boolean {
    try {
        const listing = execFileSync("/usr/bin/ss", ["-Hnltp", `sport = :${port}`], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 2000,
        });
        return linuxLoopbackOwner(
            listing,
            port,
            pid,
            (owner) => linuxProcess(owner)?.parent === pid,
        );
    } catch {
        return false;
    }
}
