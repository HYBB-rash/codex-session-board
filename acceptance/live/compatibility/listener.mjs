import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

export async function waitForListener({ identity, owns, uncontested }, delay = wait) {
    const initial = identity();
    for (let i = 0; i <= 5; i++) {
        assert.deepEqual(identity(), initial, "official process or port file changed");
        if (owns()) {
            assert.deepEqual(identity(), initial, "official process or port file changed");
            return { initial, attempts: i + 1 };
        }
        assert(uncontested(), "unexpected debug listener");
        if (i < 5) await delay(50 * 2 ** i);
    }
    throw new Error("could not verify the official listener before connecting");
}

export function monitorOwnership(listener, connection, report) {
    let sequence = 0,
        failure;
    function check() {
        if (failure) return false;
        let reason;
        try {
            reason = !listener() ? "listener" : !connection() ? "connection" : null;
        } catch (error) {
            failure = new Error("lost official process identity", { cause: error });
            report("ownership-lost", { reason: "identity", sequence, message: String(error) });
            return false;
        }
        if (reason) {
            failure = new Error(`lost official ${reason} ownership`);
            report("ownership-lost", { reason, sequence });
            return false;
        }
        sequence++;
        return true;
    }
    async function next(delay = wait) {
        const before = sequence;
        for (let i = 0; i < 100 && !failure && sequence === before; i++) await delay(50);
        if (failure) throw failure;
        assert(sequence > before, "no new ownership proof from the bridge monitor");
        return sequence;
    }
    return { check, next };
}
