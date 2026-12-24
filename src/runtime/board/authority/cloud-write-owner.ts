import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { cloudIssue } from "../../../i18n/wire/cloud.js";
import { linuxProcess } from "../../../installer/official/linux-process.js";
import { windowsProcessCreated } from "../../../installer/official/windows.js";
import { allowErrno } from "../../../installer/system-files.js";
import type { JournalWrite } from "./cloud-write-store.js";

type Writer = NonNullable<JournalWrite["writer"]>;

let localWriter: Writer | undefined;

function processCreated(pid: number): string | undefined {
    if (process.platform === "linux") {
        const running = linuxProcess(pid);
        if (running) {
            const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
            return `${boot}/${running.created}`;
        }
        return undefined;
    }
    if (process.platform === "win32") return windowsProcessCreated(pid) ?? undefined;
    return (
        execFileSync("/bin/ps", ["-p", String(pid), "-o", "lstart="], {
            encoding: "utf8",
            env: { ...process.env, LC_ALL: "C" },
        }).trim() || undefined
    );
}

export function cloudWriteOwner(): Writer {
    if (localWriter) return localWriter;
    const created = processCreated(process.pid);
    if (!created) throw new Error(cloudIssue.writeOwner);
    localWriter = { pid: process.pid, created };
    return localWriter;
}

export function cloudWriterActive(writer: Writer | undefined): boolean {
    if (!writer) return false;
    if (writer.pid === process.pid) return writer.created === cloudWriteOwner().created;
    try {
        if (!allowErrno(() => process.kill(writer.pid, 0), "ESRCH")) return false;
        const created = processCreated(writer.pid);
        return created === undefined || created === writer.created;
    } catch {
        return true;
    }
}
