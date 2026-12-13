import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { unlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { seal } from "./retirement-archive.js";
import { reconcile } from "./retirement-evidence.js";
import { evidence, oldInstallation } from "./retirement-fixture.js";

test("a matching paged read resolves a missing send receipt and never replays any native operation", (t) => {
    const sample = oldInstallation(t);
    for (const version of [6, 5]) unlinkSync(join(sample.todos, `${sample.id}.${version}.json`));
    const { result } = seal({ ...sample, writersStopped: true, draftsExported: true });
    const proof = evidence(sample, result.digest);
    const { decisions } = reconcile(result, proof);
    const checked = decisions.find(({ source }) => source.id === sample.id);
    assert.equal(checked?.source.phase, "checking");
    assert.equal(checked?.outcome, "confirmed");
    assert.equal(checked?.turn, sample.turnId);
    assert.equal(decisions.find(({ source }) => source.id === sample.deleted)?.outcome, "archived");
    assert.equal(
        decisions.find(({ source }) => source.id === sample.preparing)?.outcome,
        "pending",
    );
});

test("wrong route, storage, account and stale approval cannot attest a dispatch", (t) => {
    const sample = oldInstallation(t);
    const { result } = seal({ ...sample, writersStopped: true, draftsExported: true });
    const proof = evidence(sample, result.digest);
    for (const change of [
        { hostId: "remote-ssh-test" },
        { scope: "a".repeat(64) },
        { epoch: "" },
        { writersStopped: false },
        { stores: { ...proof.stores, todos: randomUUID() } },
        { digest: "b".repeat(64) },
    ])
        assert.throws(() => reconcile(result, { ...proof, ...change }));
});

test("partial, repeated, ambiguous and mismatched first-message evidence stays unresolved", (t) => {
    const sample = oldInstallation(t);
    const { result } = seal({ ...sample, writersStopped: true, draftsExported: true });
    const proof = evidence(sample, result.digest);
    const [thread] = proof.threads;
    assert.ok(thread);
    const [first, second] = thread.pages;
    assert.ok(first && second);
    const items = [{ type: "userMessage", clientId: sample.messageId }];
    const turn = { id: sample.turnId, items };
    for (const change of [
        { cwd: "/elsewhere" },
        { projectId: null },
        { id: randomUUID() },
        { ephemeral: true },
        { pages: [first] },
        { pages: [first, first] },
        { pages: [first, second, first] },
        { pages: [second] },
        { pages: [first, { ...second, itemsView: "summary" }] },
        { pages: [first, { ...second, data: [{ ...turn, items: [...items, ...items] }] }] },
        { pages: [first, { ...second, data: [{ ...turn, id: "another" }] }] },
        { pages: [first, { ...second, data: [turn, turn] }] },
        {
            pages: [
                first,
                {
                    ...second,
                    data: [
                        {
                            ...turn,
                            items: [{ type: "assistantMessage", clientId: sample.messageId }],
                        },
                    ],
                },
            ],
        },
    ]) {
        const { decisions } = reconcile(result, { ...proof, threads: [{ ...thread, ...change }] });
        assert.equal(decisions.find(({ source }) => source.id === sample.id)?.outcome, "pending");
    }
});

test("conflicting claims on one native thread are isolated by identity", (t) => {
    const sample = oldInstallation(t);
    sample.record(randomUUID(), 1, { kind: "complete", ...sample.handoff });
    const { result } = seal({ ...sample, writersStopped: true, draftsExported: true });
    const { decisions } = reconcile(result, evidence(sample, result.digest));
    assert.equal(decisions.filter(({ outcome }) => outcome === "conflict").length, 2);
});
