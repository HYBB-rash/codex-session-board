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
