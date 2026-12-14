import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudConversation } from "../cloud-directory.js";
import { loadedBranchSignals, readCurrentCloudActivity } from "./cloud-loaded-activity.js";
import { confirmedCloudArchiveTurn } from "./cloud-mutation.js";

function messages(origin: string | null, update_time: number | null) {
    const id = crypto.randomUUID(),
        turn = crypto.randomUUID(),
        reply = crypto.randomUUID(),
        request = crypto.randomUUID();
    const prompt = { id: turn, author: { role: "user" }, create_time: 1 };
    const answer = {
        id: reply,
        author: { role: "assistant" },
        status: "finished_successfully",
        end_turn: true,
        channel: "final",
        recipient: "all",
        update_time,
        content: { parts: ["ok"] },
        metadata: { is_complete: true, finish_details: { type: "stop" } },
    };
    const root = { id: turn, parent: null, message: prompt, children: [] as string[] };
    const output = { id: reply, parent: turn, children: [], message: answer };
    const mapping = { [turn]: root, [reply]: output };
    const detail = (status: number | null = null) =>
        cloudConversation(
            {
                conversation_id: id,
                conversation_origin: origin,
                is_archived: false,
                update_time: 20,
                mapping,
                current_node: reply,
                async_status: status,
            },
            true,
        );
    return { id, turn, reply, request, root, answer, mapping, detail };
}

function scenario(origin: string | null, update_time: number | null) {
    const { id, turn, reply, request, root, answer, mapping, detail } = messages(
        origin,
        update_time,
    );
    const atoms = {
        jS: { value: id },
        R1: { value: String(crypto.randomUUID()) },
        fl: { value: true },
        uh: { value: origin },
        zn: { value: null },
        Jv: { value: mapping },
        Od: { value: String(turn) },
        Dm: { value: { [turn]: { isOptimistic: false, omittedErrorChildCount: 0 } } },
        iU: { value: null },
        H: { value: true },
        xG: { value: true },
        fY: {
            value: {
                requestId: turn,
                promptMessageId: turn,
                isTemporaryChat: false,
                retryPending: false,
            },
        },
        LT: { value: request as string | null },
        rG: { value: null as unknown },
        MS: { value: null as unknown },
        i4: { value: null as unknown },
        F1: { value: "streaming" },
        r4: { value: null as number | null },
        Wb: { value: false },
        HZ: { value: null },
        gh: { value: null },
    };
    const scope = { get: <T>(atom: { value: T }) => atom.value, set: undefined };
    const { bound } = loadedBranchSignals(scope, atoms);
    const row = detail();
    const read = () => readCurrentCloudActivity(scope, atoms, row.id);
    assert(bound.check({ ...row, activity: null }, read() ?? undefined));
    const signal = () => bound.signal(row.id, scope, true);
    root.children.push(reply);
    atoms.Od.value = reply;
    return { detail, bound, read, atoms, signal, answer, request, scope };
}

function close({ atoms, request, signal }: ReturnType<typeof scenario>) {
    atoms.LT.value = null;
    atoms.H.value = atoms.xG.value = false;
    atoms.F1.value = "idle";
    atoms.MS.value = request;
    atoms.rG.value = { status: "completed", streamRequestId: request };
    atoms.i4.value = { result: "completed", requestId: request };
    signal();
}

for (const origin of [null, "tpp"]) {
    const source = origin ? "Work" : "Chat";
    for (const time of [null, 20]) {
        for (const status of [null, 5, 6, 7]) {
            test(`${source} keeps a transient handoff (${status}, ${time}) after in-place replacement and a lost tree`, (t) => {
                t.mock.timers.enable({ apis: ["Date"], now: 10000 });
                const trial = scenario(origin, time);
                const { bound, read, detail, signal, atoms, answer } = trial;
                const metadata = answer.metadata;
                if (!status) answer.metadata = { ...metadata, ...{ trigger_async_ux: true } };
                atoms.r4.value = status;
                signal();
                answer.metadata = metadata;
                atoms.r4.value = null;
                signal();
                close(trial);
                for (const visible of [true, false, true]) {
                    const row = detail();
                    assert(bound.check(row, visible ? (read() ?? undefined) : undefined));
                    assert.equal(row.activity?.phase ?? null, null);
                    assert.equal(row.activity?.pendingReply, undefined);
                    assert.equal(confirmedCloudArchiveTurn(row), undefined);
                    assert.equal(row.phaseConflict, "handoff");
                    atoms.fl.value = !atoms.fl.value;
                    t.mock.timers.tick(1200);
                }
            });
        }
    }
    test(`${source} exact detail cannot grant archive for a background task`, () => {
        const { detail } = scenario(origin, 20);
        for (const status of [3, 5, 6, 7])
            assert.equal(confirmedCloudArchiveTurn(detail(status)), undefined);
        assert(confirmedCloudArchiveTurn(detail()));
    });
}

function contradict({ answer, atoms, request }: ReturnType<typeof scenario>, kind: string) {
    if (kind === "provisional") Object.assign(answer.metadata, { clientOnlyMessage: true });
    if (kind === "failed") atoms.rG.value = { status: "failed", streamRequestId: request };
    if (kind === "mismatched")
        atoms.i4.value = {
            result: "completed",
            requestId: request,
            terminalMessageId: crypto.randomUUID(),
        };
    if (kind === "attempt") atoms.R1.value = crypto.randomUUID();
    if (kind === "another input") atoms.fY.value.promptMessageId = crypto.randomUUID();
    if (kind === "old callback")
        atoms.i4.value = { result: "completed", requestId: crypto.randomUUID() };
}

for (const origin of [null, "tpp"]) {
    const source = origin ? "Work" : "Chat";
    for (const time of [null, 20]) {
        test(`${source} contradictory receipts and provisional answers cannot settle a bound reply (${time})`, (t) => {
            t.mock.timers.enable({ apis: ["Date"], now: 10000 });
            for (const kind of [
                "provisional",
                "failed",
                "mismatched",
                "attempt",
                "another input",
                "old callback",
            ]) {
                const trial = scenario(origin, time);
                const { signal, detail, bound, read } = trial;
                signal();
                close(trial);
                contradict(trial, kind);
                signal();
                for (let i = 0; i < 2; i++) {
                    const row = detail();
                    if (!bound.check(row)) row.activity = read();
                    assert.equal(row.activity?.phase?.terminal ?? false, false, kind);
                    assert.equal(confirmedCloudArchiveTurn(row), undefined);
                    t.mock.timers.tick(1200);
                }
            }
        });
    }
}

test("a bound in-flight output observes handoff changes even when the selected message ID stays fixed", () => {
    const trial = scenario("tpp", 20);
    const { bound, atoms, scope, detail, answer } = trial;
    const id = detail().id;
    const signal = () => {
        let watching = false;
        bound.signal(
            id,
            {
                get<T>(atom: { value: T }) {
                    if (atom === atoms.Jv) watching = true;
                    return scope.get(atom);
                },
            },
            true,
        );
        return watching;
    };
    assert.equal(signal(), true);
    const original = answer.metadata;
    answer.metadata = { ...original, ...{ trigger_async_ux: true } };
    signal();
    answer.metadata = original;
    close(trial);
    assert.equal(signal(), false);
    const row = detail();
    assert(bound.check(row));
    assert.equal(row.phaseConflict, "handoff");
    assert.equal(confirmedCloudArchiveTurn(row), undefined);
});
