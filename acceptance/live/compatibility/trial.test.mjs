import assert from "node:assert/strict";
import { test } from "node:test";
import { journal } from "./trial.mjs";

const fail = (error) => async () => {
    throw error;
};

test("completion, evidence and release failures cannot replace the original interaction", async () => {
    const log = [];
    const run = journal((phase, value) => log.push({ phase, ...value }));
    const first = new Error("opened board drawer");
    const completion = new Error("completed turn", { cause: new Error("platform not found") });
    await assert.rejects(
        run(
            "window",
            () =>
                run(
                    "cycle",
                    fail(first),
                    { completion: fail(completion) },
                    fail(Error("screenshot")),
                ),
            { close: fail(Error("bridge stopped")), disconnect: () => {} },
        ),
        (error) => error === first,
    );
    const errors = log.filter((x) => x.phase === "failure");
    assert.deepEqual(
        errors.map((x) => x.name),
        ["cycle", "cycle-evidence", "completion", "close"],
    );
    assert.match(errors[2].cause.message, /platform not found/);
    assert.deepEqual(log.at(-1), { phase: "cleanup", name: "disconnect", success: true });
});

test("cleanup failure blocks an otherwise successful scenario", async () => {
    const run = journal(() => {});
    await assert.rejects(
        run("complete", () => true, { close: fail(Error("lost")) }),
        /lost/,
    );
    assert.equal(await run("pass", () => "ok"), "ok");
});
