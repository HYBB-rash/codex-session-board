import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync } from "node:fs";

export function lock(location, wait = 0, shared = false) {
    const fd = openSync(
        location,
        constants.O_DIRECTORY | constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
        execFileSync("/usr/bin/flock", [shared ? "-s" : "-x", "-w", String(wait), "3"], {
            stdio: ["ignore", "ignore", "pipe", fd],
            timeout: (wait + 5) * 1000,
        });
    } catch (error) {
        closeSync(fd);
        throw new Error(
            wait || shared
                ? `maintenance ledger busy: ${location}`
                : `repair running or incomplete: ${location}`,
            { cause: error },
        );
    }
    return () => closeSync(fd);
}

export function lockLedgers(root) {
    const held = new Map([[root, lock(root, 45)]]);
    return {
        protect(linked) {
            if (!held.has(linked)) held.set(linked, lock(linked, 0, true));
        },
        release() {
            for (const close of [...held.values()].reverse()) close();
        },
    };
}

export function inLedger(root, action) {
    const ledger = lockLedgers(root);
    try {
        return action(ledger.protect);
    } finally {
        ledger.release();
    }
}
