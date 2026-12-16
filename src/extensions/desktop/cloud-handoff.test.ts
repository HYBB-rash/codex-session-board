import assert from "node:assert/strict";
import { test } from "node:test";
import { receiptStoppedCloudActivity } from "../cloud-activity.js";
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
    const output = { id: reply, parent: turn, children: [] as string[], message: answer };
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

function scenario(origin: string | null, update_time: number | null, previouslyLoaded = false) {
    const { id, turn, reply, request, root, answer, mapping, detail } = messages(
        origin,
        update_time,
    );
    const atoms = {
        jS: { value: id },
        R1: { value: String(crypto.randomUUID()) },
        fl: { value: true },
        stopping: { value: false },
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
    const output = mapping[reply];
    assert(output);
    if (!previouslyLoaded) delete mapping[reply];
    assert(bound.check({ ...row, activity: null }, read() ?? undefined));
    mapping[reply] = output;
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

function closedWait(origin: string | null, end: string) {
    const trial = scenario(origin, 20);
    const { signal, answer, bound, detail } = trial;
    const final = {
        ...answer,
        id: crypto.randomUUID(),
        metadata: { ...answer.metadata },
        update_time: end === "untimed" ? null : 25,
    };
    Object.assign(answer.metadata, {
        codex_request_user_input: { request_id: "q", is_blocking: true, status: "pending" },
    });
    signal();
    close(trial);
    const row = detail();
    assert(bound.check(row));
    assert.equal(row.activity?.waiting, "input");
    const check = () => {
        const current = detail();
        assert(bound.check(current));
        return current;
    };
    return { trial, check, final };
}

test("a fresh request can continue a closed wait only after its matched response, with an independently dated result", () => {
    for (const origin of [null, "tpp"]) {
        for (const end of ["correct", "stale", "unhandled", "untimed"]) {
            const { trial, check, final } = closedWait(origin, end);
            const { atoms, signal } = trial;
            const response = {
                id: crypto.randomUUID(),
                author: { role: "user" },
                status: "finished_successfully",
                metadata: {
                    is_visually_hidden_from_conversation: true,
                    codex_request_user_input_response: {
                        request_id: end === "unhandled" ? "other" : "q",
                    },
                },
            };
            atoms.H.value = atoms.xG.value = true;
            atoms.R1.value = crypto.randomUUID();
            const next = crypto.randomUUID();
            atoms.LT.value = next;
            const append = (message: { id: string }) => {
                const parent = atoms.Od.value;
                atoms.Jv.value[parent]?.children.push(message.id);
                Object.assign(atoms.Jv.value, {
                    [message.id]: { id: message.id, parent, children: [], message },
                });
                atoms.Od.value = message.id;
                signal();
            };
            append(response);
            assert.equal(
                check().activity?.phase?.state,
                end === "unhandled" ? "blocked" : "in_progress",
            );
            append(final);
            close({ ...trial, request: end === "stale" ? trial.request : next });
            const result = check();
            assert.equal(result.activity?.phase?.state === "review", end === "correct", end);
            assert.equal(
                confirmedCloudArchiveTurn(result)?.messageId,
                end === "correct" ? final.id : undefined,
            );
        }
    }
});

for (const origin of [null, "tpp"]) {
    test(`${origin ?? "chat"} observes in-place corrections after close only while the selected attempt matches`, () => {
        const trial = scenario(origin, 20);
        const { atoms, detail, bound, scope, signal } = trial;
        const id = detail().id;
        function subscribed() {
            let subscribed = false;
            bound.signal(
                id,
                {
                    get<T>(atom: { value: T }) {
                        if (atom === atoms.Jv) subscribed = true;
                        return scope.get(atom);
                    },
                },
                true,
            );
            return subscribed;
        }
        signal();
        close(trial);
        assert(subscribed());
        const row = detail();
        assert(bound.check(row));
        assert(confirmedCloudArchiveTurn(row));
        assert(subscribed());
        atoms.R1.value = crypto.randomUUID();
        assert(!subscribed());
    });
}

test("a reply present before the acknowledged request cannot certify a new completion or archive", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 10000 });
    for (const origin of [null, "tpp"]) {
        for (const time of [null, 20]) {
            const trial = scenario(origin, time, true);
            trial.signal();
            close(trial);
            for (let read = 0; read < 2; read++) {
                const row = trial.detail();
                assert(trial.bound.check(row));
                assert.equal(row.activity?.phase?.terminal ?? false, false);
                assert.equal(confirmedCloudArchiveTurn(row), undefined);
                t.mock.timers.tick(1100);
            }
        }
    }
});

function cancelledResponse(
    { atoms, request, answer }: ReturnType<typeof scenario>,
    change: string,
) {
    const turn = atoms.fY.value.promptMessageId;
    const origin = atoms.uh.value;
    atoms.H.value = atoms.xG.value = false;
    atoms.F1.value = "idle";
    atoms.LT.value = null;
    atoms.rG.value = {
        status: "interrupted",
        streamRequestId: change === "end" ? crypto.randomUUID() : request,
    };
    const stoppedResponse = {
        leafId: change === "leaf" ? turn : answer.id,
        ...(origin === null && { promptMessageId: turn }),
    };
    atoms.i4.value = {
        result: change === "success" ? "completed" : "cancelled",
        requestId: change === "result" ? crypto.randomUUID() : request,
        stoppedResponse,
    };
    Object.assign(answer.metadata, {
        finish_details: {
            type: "interrupted",
            reason: change === "unknown" ? "network" : "client_stopped",
        },
    });
    if (change === "undated") answer.update_time = null;
    if (change === "input") atoms.fY.value.promptMessageId = crypto.randomUUID();
    if (change === "branch") atoms.Jv.value[turn]?.children.push("another reply");
}
function stopped(origin: string | null, change = "", pressed = true) {
    const session = scenario(origin, 14);
    const { atoms, detail, bound, read, signal } = session;
    const selected = detail();
    bound.retain(() => selected);
    if (change === "optimistic") atoms.fY.value.retryPending = true;
    if (pressed) bound.requestStop(selected.id, read());
    atoms.fY.value.retryPending = false;
    if (change === "attempt") atoms.R1.value = crypto.randomUUID();
    if (change === "withdrawn") bound.retain(() => undefined);
    if (change === "handoff") atoms.r4.value = 5;
    if (change === "hold") atoms.Wb.value = true;
    cancelledResponse(session, change);
    signal();
    const row = detail();
    if (change === "busy") row.running = true;
    bound.check(row, read());
    return row.activity;
}
for (const origin of [null, "tpp"])
    test(`${origin ?? "chat"} stop needs the current trusted request, both receipts and a dated interruption on the selected path`, () => {
        const verified = stopped(origin);
        assert.equal(verified?.phase?.termination, "user-stop");
        assert.equal(verified?.phase?.state, "review");
        assert.equal(verified?.phase?.at, 14);
        assert.equal(verified?.replyAt, null);
        assert.notEqual(stopped(origin, "", false)?.phase?.termination, "user-stop");
        for (const change of [
            "attempt",
            "withdrawn",
            "optimistic",
            "handoff",
            "hold",
            "busy",
            "end",
            "leaf",
            "success",
            "result",
            "unknown",
            "undated",
            "input",
            "branch",
        ])
            assert.notEqual(stopped(origin, change)?.phase?.termination, "user-stop", change);
    });

test("a synthetic stop click does not even resolve the current Chat target", () => {
    const { atoms, scope } = scenario(null, 14);
    let reads = 0;
    const view = loadedBranchSignals(scope, atoms, undefined, () => {
        reads++;
        return undefined;
    });
    view.stopClicked(new Event("click"));
    assert.equal(reads, 0);
});

test("expired click evidence cannot authorize a later cancellation", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 3000 });
    const session = scenario("tpp", 14);
    const before = session.detail();
    session.bound.retain(() => before);
    session.bound.requestStop(before.id, session.read());
    t.mock.timers.tick(31000);
    cancelledResponse(session, "");
    const row = session.detail();
    session.bound.check(row, null);
    assert.notEqual(row.activity?.phase?.termination, "user-stop");
});

function provisionalCancellation(origin: string | null, change: string) {
    const trial = scenario(origin, 14);
    const { bound, atoms, answer, detail, read } = trial;
    const row = detail(),
        turn = atoms.fY.value.promptMessageId;
    const input = atoms.Jv.value[turn],
        ack = atoms.Dm.value[turn];
    assert(input && ack);
    bound.clear();
    bound.retain(() => row);
    ack.isOptimistic = true;
    if (change === "omitted") ack.omittedErrorChildCount = 1;
    if (change === "retry") atoms.fY.value.retryPending = true;
    atoms.Od.value = turn;
    input.children = [];
    assert.equal(read(), null);
    bound.requestStop(row.id, read());
    assert.equal(bound.has(row.id), false);
    if (change === "withdrawn") bound.retain(() => undefined);
    atoms.fY.value.retryPending = false;
    atoms.Od.value = answer.id;
    input.children = [answer.id];
    if (change !== "optimistic") delete atoms.Dm.value[turn];
    const exchange = crypto.randomUUID();
    Object.assign(input.message, {
        status: "finished_successfully",
        update_time: change === "undated" ? null : 13,
        metadata: { turn_exchange_id: exchange },
    });
    Object.assign(answer.metadata, {
        turn_exchange_id: change === "other" ? crypto.randomUUID() : exchange,
        clientOnlyMessage: change === "client-only",
    });
    cancelledResponse(trial, change === "undated" ? "" : change);
    if (change === "unread") atoms.r4.value = 4;
    const next = detail();
    if (change === "unlisted") next.storedOnly = true;
    if (change === "older") next.updatedAt = 0.5;
    bound.check(next, read());
    return next.activity?.phase?.termination;
}

test("a stop on a provisional input waits for the actual dated input and output from that exchange", () => {
    for (const origin of [null, "tpp"]) {
        assert.equal(provisionalCancellation(origin, ""), "user-stop");
        assert.equal(provisionalCancellation(origin, "unread"), "user-stop");
        for (const change of [
            "omitted",
            "retry",
            "withdrawn",
            "optimistic",
            "undated",
            "other",
            "client-only",
            "unlisted",
            "older",
            "input",
            "end",
            "result",
            "unknown",
            "branch",
            "leaf",
        ])
            assert.notEqual(provisionalCancellation(origin, change), "user-stop", change);
    }
});

function stoppedOnContext(change: string) {
    const session = scenario(null, 14);
    const { atoms, detail, bound, read, signal, answer } = session;
    const turn = atoms.fY.value.promptMessageId;
    const input = atoms.Jv.value[turn];
    assert(input);
    const exchange = {
        turn_exchange_id: crypto.randomUUID(),
        turn_id: crypto.randomUUID(),
        request_id: crypto.randomUUID(),
    };
    Object.assign(input.message, { metadata: exchange });
    const context = crypto.randomUUID();
    const system = {
        id: context,
        parent: turn,
        children: [] as string[],
        message: {
            id: context,
            author: { role: "system" },
            create_time: 2,
            content: { content_type: "text" },
            status: "finished_successfully",
            end_turn: null,
            channel: null,
            recipient: "all",
            metadata: { ...exchange, parent_id: turn, is_visually_hidden_from_conversation: true },
        },
    };
    Object.assign(atoms.Jv.value, { [context]: system });
    input.children = [context];
    atoms.Od.value = context;
    const row = detail();
    bound.retain(() => row);
    const atStop = read();
    assert.equal(atStop?.phase?.state, "in_progress");
    bound.requestStop(row.id, atStop);
    const selected = change === "replaced" ? crypto.randomUUID() : context;
    if (selected !== context) {
        Object.assign(atoms.Jv.value, {
            [selected]: { ...system, id: selected, message: { ...system.message, id: selected } },
        });
    }
    input.children = [selected, answer.id];
    atoms.Od.value = answer.id;
    Object.assign(answer.content, { content_type: "text" });
    Object.assign(answer.metadata, {
        ...exchange,
        turn_id: crypto.randomUUID(),
        request_id: change === "request" ? crypto.randomUUID() : exchange.request_id,
        parent_id: change === "detached" ? turn : selected,
    });
    if (change === "unlinked-model") {
        system.message.author.role = "assistant";
        system.message.content.content_type = "model_editable_context";
        Object.assign(answer.metadata, { parent_id: turn });
    }
    cancelledResponse(session, change);
    signal();
    const result = detail();
    bound.check(result, read());
    return result.activity?.phase?.termination;
}

test("the stopped reply must link back through the hidden context selected at click time", () => {
    assert.equal(stoppedOnContext(""), "user-stop");
    for (const change of ["detached", "replaced", "request", "leaf", "unlinked-model"])
        assert.notEqual(stoppedOnContext(change), "user-stop", change);
});

test("a stop receipt can settle a hidden-only branch before an assistant interruption is stored", () => {
    for (const origin of [null, "tpp"]) {
        const session = scenario(origin, 14);
        const { atoms, detail, bound, read, signal } = session;
        const turn = atoms.fY.value.promptMessageId;
        const prompt = atoms.Jv.value[turn] as unknown as { children: string[] };
        const hidden = crypto.randomUUID();
        const request = atoms.LT.value;
        prompt.children = [hidden];
        (atoms.Jv.value as unknown as Record<string, unknown>)[hidden] = {
            id: hidden,
            parent: turn,
            children: [],
            message: {
                id: hidden,
                author: { role: "system" },
                content: { content_type: "text" },
                status: "finished_successfully",
                end_turn: null,
                channel: null,
                recipient: "all",
                create_time: 2,
                metadata: { is_visually_hidden_from_conversation: true, parent_id: turn },
            },
        };
        atoms.Od.value = turn;
        bound.retain(() => detail());
        const initial = detail();
        bound.check(initial, read());
        bound.requestStop(initial.id, initial.activity ?? null);
        atoms.H.value = atoms.xG.value = false;
        atoms.F1.value = "idle";
        atoms.LT.value = null;
        atoms.rG.value = { status: "interrupted", streamRequestId: request };
        atoms.i4.value = {
            result: "cancelled",
            requestId: request,
            stoppedResponse: { leafId: turn, promptMessageId: turn },
        };
        atoms.MS.value = null;
        signal();
        assert(
            receiptStoppedCloudActivity(
                { mapping: atoms.Jv.value, current_node: atoms.Od.value },
                turn,
                { end: atoms.rG.value, result: atoms.i4.value },
            ),
        );
        assert.equal(
            receiptStoppedCloudActivity(
                { mapping: atoms.Jv.value, current_node: atoms.Od.value },
                turn,
                { end: atoms.rG.value, result: atoms.i4.value },
            )?.phase?.termination,
            "user-stop",
        );
    }
});

function closingNativeStop(change: string) {
    const trial = scenario(change === "work" ? "tpp" : null, 14);
    const { atoms, answer, bound, read, detail, signal } = trial;
    const row = detail();
    bound.retain(() => row);
    if (change === "already-stopping") atoms.stopping.value = true;
    if (change !== "no-click") bound.requestStop(row.id, read());
    atoms.stopping.value = true;
    if (change !== "no-live-stop") signal();
    if (change === "ended-early") {
        atoms.stopping.value = false;
        signal();
        atoms.stopping.value = true;
    }
    if (change === "other-attempt") atoms.R1.value = crypto.randomUUID();
    if (change === "handoff") {
        atoms.r4.value = 5;
        signal();
        atoms.r4.value = null;
    }
    if (change !== "missed-close") {
        atoms.H.value = atoms.xG.value = false;
        atoms.F1.value = "idle";
        atoms.i4.value = { result: "completed", requestId: trial.request };
        atoms.MS.value = trial.request;
        signal();
        close(trial);
        if (!change) {
            const pending = detail();
            bound.check(pending, read());
            assert(!pending.activity?.phase?.terminal);
        }
    }
    if (change === "other-output") {
        atoms.Od.value = crypto.randomUUID();
        signal();
        atoms.Od.value = answer.id;
    }
    return trial;
}

function cancellationAfterClose(change = "") {
    const trial = closingNativeStop(change);
    const { atoms, answer, bound, read, detail, signal, request } = trial;
    const turn = atoms.fY.value.promptMessageId;
    const input = atoms.Jv.value[turn];
    assert(input);
    cancelledResponse(trial, change);
    atoms.rG.value = { status: "completed", streamRequestId: request };
    atoms.MS.value = change === "no-message" ? null : request;
    const result = {
        requestId: change === "wrong" ? crypto.randomUUID() : null,
        result: "cancelled",
    };
    atoms.i4.value = result;
    signal();
    atoms.i4.value = {
        ...result,
        stoppedResponse: {
            leafId: change === "leaf" ? turn : answer.id,
            ...(change === "foreign-prompt" && { promptMessageId: crypto.randomUUID() }),
        },
    };

    if (change !== "missed-cancel") signal();
    atoms.stopping.value = false;
    signal();
    const exchange = crypto.randomUUID();
    Object.assign(input.message, {
        update_time: 12,
        status: "finished_successfully",
        metadata: { turn_exchange_id: exchange },
    });
    Object.assign(answer.metadata, {
        turn_exchange_id: change === "exchange" ? crypto.randomUUID() : exchange,
    });
    if (change !== "still-local") Reflect.deleteProperty(atoms.Dm.value, turn);
    signal();
    const resultRow = detail();
    bound.check(resultRow, read());
    return resultRow.activity?.phase?.termination;
}

test("a Chat stop may finish after the stream closes only during the witnessed native cancellation", () => {
    assert.equal(cancellationAfterClose(), "user-stop");
    for (const change of [
        "no-click",
        "work",
        "already-stopping",
        "no-live-stop",
        "ended-early",
        "other-attempt",
        "handoff",
        "other-output",
        "missed-close",
        "no-message",
        "wrong",
        "leaf",
        "missed-cancel",
        "foreign-prompt",
        "exchange",
        "still-local",
        "unknown",
        "undated",
    ])
        assert.notEqual(cancellationAfterClose(change), "user-stop", change);
});
