import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync } from "node:fs";

export function lock(location, wait = 0) {
    const fd = openSync(
        location,
        constants.O_DIRECTORY | constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
        execFileSync("/usr/bin/flock", ["-w", String(wait), "3"], {
            stdio: ["ignore", "ignore", "pipe", fd],
            timeout: (wait + 5) * 1000,
        });
    } catch (error) {
        closeSync(fd);
        throw new Error(
            wait
                ? `maintenance ledger busy: ${location}`
                : `repair running or incomplete: ${location}`,
            { cause: error },
        );
    }
    return () => closeSync(fd);
}

export function inLedger(root, action) {
    const release = lock(root, 45);
    try {
        return action();
    } finally {
        release();
    }
}
