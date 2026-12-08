import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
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
    isBundledChild: (owner: number) => boolean = () => false,
): boolean {
    const rows = listing.trim().split("\n");
    if (rows.length !== 1) return false;
    const fields = rows[0]?.trim().split(/\s+/);
    if (fields?.[0] !== "LISTEN" || fields[3] !== `127.0.0.1:${port}`) return false;
    const owners = [...(rows[0] ?? "").matchAll(/\bpid=(\d+)\b/g)].map((owner) => Number(owner[1]));
    return owners.includes(pid) && owners.every((owner) => owner === pid || isBundledChild(owner));
}

export function linuxOwnsPort(port: number, pid: number): boolean {
    try {
        const listing = execFileSync("/usr/bin/ss", ["-Hnltp", `sport = :${port}`], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 2000,
        });
        const app = linuxProcess(pid);
        if (!app) return false;
        const bundledServer = join(dirname(app.binary), "resources", "codex");
        return linuxLoopbackOwner(listing, port, pid, (owner) => {
            const child = linuxProcess(owner);
            return child?.parent === pid && child.binary === bundledServer;
        });
    } catch {
        return false;
    }
}
