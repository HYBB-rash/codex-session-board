import { randomUUID } from "node:crypto";
import { linkSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { compatIssue } from "../../i18n/wire/compat.js";
import { allowErrno, writePrivateFile } from "../../installer/system-files.js";
import { readServiceIdentity, type ServiceIdentity } from "./identity.js";
import { readPrivateJson } from "./private-file.js";
import { processStartIdentity, processStartTime } from "./process.js";

export interface Receipt {
    readonly app: "codex-session-board";
    readonly url: string;
    readonly clientToken: string;
    readonly instance: string;
    readonly pid: number;
    readonly processStart?: string;
    readonly service?: ServiceIdentity;
}

interface ReceiptFile {
    readonly receipt: Receipt;
    readonly modifiedAt: number;
}

const pathFor = (stateDir: string) => join(stateDir, "board-service.json");
const processStartFormat = /^(?:darwin:\d+|linux:[\da-f-]{36}:pid:\[\d+\]:\d+)$/;

function validLoopbackUrl(url: string): boolean {
    const match = /^http:\/\/127\.0\.0\.1(?::([1-9]\d{0,4}))?\/$/.exec(url);
    return match !== null && Number(match[1] ?? 80) <= 65535;
}

function readReceiptFile(stateDir: string): ReceiptFile | null {
    const file = readPrivateJson(pathFor(stateDir), 4096, compatIssue.permissions);
    if (!file) return null;
    const receipt = file.value as Partial<Receipt> | null;
    if (
        receipt?.app !== "codex-session-board" ||
        typeof receipt.url !== "string" ||
        !validLoopbackUrl(receipt.url) ||
        typeof receipt.clientToken !== "string" ||
        !/^[\da-f]{64}$/.test(receipt.clientToken) ||
        typeof receipt.instance !== "string" ||
        typeof receipt.pid !== "number" ||
        !Number.isSafeInteger(receipt.pid) ||
        receipt.pid <= 0 ||
        (receipt.processStart !== undefined &&
            (typeof receipt.processStart !== "string" ||
                !processStartFormat.test(receipt.processStart))) ||
        (receipt.service !== undefined && !readServiceIdentity(receipt.service))
    ) {
        throw new Error(compatIssue.format);
    }
    return { receipt: receipt as Receipt, modifiedAt: file.modifiedAt };
}

export function readReceipt(stateDir: string): Receipt | null {
    return readReceiptFile(stateDir)?.receipt ?? null;
}

export function releaseReceipt(stateDir: string, receipt: Receipt): void {
    if (readReceipt(stateDir)?.instance === receipt.instance) unlinkSync(pathFor(stateDir));
}

function hasLiveOwner({ receipt, modifiedAt }: ReceiptFile): boolean {
    if (!allowErrno(() => process.kill(receipt.pid, 0), "ESRCH")) return false;
    if (receipt.processStart !== undefined) {
        const current = processStartIdentity(receipt.pid);
        return current === null || current === receipt.processStart;
    }
    const current = processStartTime(receipt.pid);
    const legacyClockToleranceMs = 2000;
    return current === null || current <= modifiedAt + legacyClockToleranceMs;
}

export function readActiveReceipt(stateDir: string): Receipt | null {
    const file = readReceiptFile(stateDir);
    return file && hasLiveOwner(file) ? file.receipt : null;
}

export function requireInactiveReceipt(stateDir: string): Receipt | null {
    const previous = readReceiptFile(stateDir);
    if (previous && hasLiveOwner(previous)) throw new Error(compatIssue.running);
    return previous?.receipt ?? null;
}

export function writeReceipt(stateDir: string, receipt: Receipt): void {
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const previous = requireInactiveReceipt(stateDir);
    if (previous) releaseReceipt(stateDir, previous);
    const destination = pathFor(stateDir);
    const temporary = `${destination}.${randomUUID()}.tmp`;
    writePrivateFile(temporary, JSON.stringify(receipt));
    try {
        linkSync(temporary, destination);
    } finally {
        unlinkSync(temporary);
    }
}
