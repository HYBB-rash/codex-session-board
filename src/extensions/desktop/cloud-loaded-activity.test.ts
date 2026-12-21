import assert from "node:assert/strict";
import { test } from "node:test";
import {
    readCurrentCloudActivity,
    readLoadedCloudActivity,
    waitForLoadedCloudActivity,
    waitForSubmittedCloudActivity,
} from "./cloud-loaded-activity.js";
import { isThreadId } from "./identity.js";
import type { DesktopScope } from "./world.js";

function loadedTurn() {
    const id = "00000000-0000-4000-8000-000000000001";
    assert(isThreadId(id));
    const prompt = "00000000-0000-4000-8000-000000000002";
    const atoms = {
        jS: { value: id as string },
        H: { value: false },
        iU: { value: null as string | null },
        Od: { value: "reply" },
        Jv: {
            value: {
                prompt: {
                    parent: null,
                    message: { id: prompt, author: { role: "user" }, create_time: 15 },
                },
                reply: {
                    parent: "prompt",
                    message: {
                        id: "reply",
                        author: { role: "assistant" },
                        status: "finished_successfully",
                        end_turn: true,
                        content: { parts: ["Answer"] },
                        update_time: 20,
                    },
                },
            },
        },
    };
    const scope: DesktopScope = {
        get<T>(atom: { value: T }, key?: string): T {
            assert.equal(key, id);
            return atom.value;
        },
        set: undefined,
    };
    return { id, prompt, atoms, scope };
}

test("loaded App messages confirm only the same conversation's visible and acknowledged turn", () => {
    const { id, prompt, atoms, scope } = loadedTurn();
    const read = (turnId = prompt, terminal = true) =>
        readLoadedCloudActivity(scope, atoms, id, { turnId, terminal });
    assert.equal(read()?.phase?.state, "review");
    assert.equal(read()?.replyAt, 20);
    assert.equal(read("another-turn"), null);
    atoms.iU.value = prompt;
    assert.equal(read(), null);
    atoms.iU.value = null;
    atoms.H.value = true;
    assert.equal(read(), null);
    atoms.H.value = false;
    atoms.Od.value = "prompt";
    assert.equal(read(), null);
    atoms.Od.value = "reply";
    atoms.jS.value = "another-conversation";
    assert.equal(read(), null);
    atoms.jS.value = id;
    atoms.Od.value = "prompt";
    assert.equal(read(prompt, false), null);
    atoms.H.value = true;
    assert.equal(read(prompt, false)?.phase?.at, 15);
    assert.equal(read(prompt, false)?.phase?.state, "in_progress");
    atoms.iU.value = prompt;
    assert.equal(read(prompt, false), null);
    atoms.iU.value = null;
    atoms.Jv.value.prompt.message.create_time = 0;
    assert.equal(read(prompt, false), null);
});

function optimisticTurn() {
    const { id, prompt, atoms, scope } = loadedTurn();
    atoms.iU.value = prompt;
    atoms.Od.value = "prompt";
    let update: Parameters<NonNullable<DesktopScope["watch"]>>[0] | undefined;
    scope.watch = (listener) => {
        assert.equal(update, undefined);
        update = listener;
        update(scope);
        return () => {
            update = undefined;
        };
    };
    const pending = (signal: AbortSignal) =>
        waitForLoadedCloudActivity(scope, atoms, id, { turnId: prompt, terminal: false }, signal);
    const changed = () => update?.(scope);
    return { id, prompt, atoms, scope, pending, changed, watching: () => Boolean(update) };
}

test("a visible optimistic turn is confirmed on the App acknowledgement without another hint", async () => {
    const { atoms, pending, changed, watching } = optimisticTurn();
    const result = pending(new AbortController().signal);
    assert(watching());
    atoms.H.value = true;
    changed();
    await Promise.resolve();
    assert(watching(), "running by itself is still optimistic");
    atoms.iU.value = null;
    changed();
    assert.equal((await result)?.phase.state, "in_progress");
    assert.equal(watching(), false);
});

test("the acknowledgement wait releases its App watcher on departure or timeout", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { atoms, pending, changed, watching } = optimisticTurn();
    const departure = new AbortController();
    let result = pending(departure.signal);
    assert(watching());
    departure.abort();
    assert.equal(await result, null);
    assert.equal(watching(), false);

    result = pending(new AbortController().signal);
    assert(watching());
    t.mock.timers.tick(1250);
    assert.equal(await result, null);
    assert.equal(watching(), false);
    atoms.H.value = true;
    atoms.iU.value = null;
    changed();
});

test("unrelated and terminal hints do not wait for an optimistic turn", async () => {
    const { id, prompt, atoms, scope, watching } = optimisticTurn();
    const signal = new AbortController().signal;
    const oldTurn = "00000000-0000-4000-8000-000000000008";
    const stale = waitForLoadedCloudActivity(
        scope,
        atoms,
        id,
        { turnId: oldTurn, terminal: false },
        signal,
    );
    const terminal = waitForLoadedCloudActivity(
        scope,
        atoms,
        id,
        { turnId: prompt, terminal: true },
        signal,
    );
    assert.equal(watching(), false);
    assert.deepEqual(await Promise.all([stale, terminal]), [null, null]);
});

test("a running turn can wait for explicit App failure without supplying a successful reply", async () => {
    const { id, prompt, atoms, scope, changed, watching } = optimisticTurn();
    atoms.H.value = true;
    atoms.iU.value = null;
    const signal = new AbortController().signal;
    const hint = { turnId: prompt, terminal: true };
    const result = waitForLoadedCloudActivity(scope, atoms, id, hint, signal, true);
    assert(watching());
    atoms.H.value = false;
    changed();
    await Promise.resolve();
    assert(watching(), "ending the stream without terminal evidence is still ambiguous");
    atoms.Od.value = "reply";
    Object.assign(atoms.Jv.value.reply.message, {
        metadata: { finish_details: { type: "interrupted", reason: "server_error" } },
    });
    changed();
    const failure = await result;
    assert.equal(failure?.phase.state, "blocked");
    assert.match(failure.phase.reason, /请求失败/);
    assert.equal(failure.replyAt, null);
    assert.equal(watching(), false);
    Object.assign(atoms.Jv.value.reply.message, {
        metadata: { finish_details: { type: "interrupted", reason: "client_stopped" } },
    });
    assert.equal(readLoadedCloudActivity(scope, atoms, id, hint), null);
    Object.assign(atoms.Jv.value.reply.message, {
        metadata: { finish_details: { type: "interrupted", reason: "server_error" } },
    });
    atoms.Jv.value.reply.message.update_time = 0;
    assert.equal(readLoadedCloudActivity(scope, atoms, id, hint), null);
});

test("an assigned draft can settle its first acknowledged turn from either App key", async () => {
    const { id, prompt, atoms } = loadedTurn();
    const draft = `local-chatgpt:${prompt}`;
    let assigned = false;
    let acknowledge!: () => void;
    let watching = false;
    atoms.H.value = true;
    atoms.iU.value = prompt;
    atoms.Od.value = "prompt";
    const scope: DesktopScope = {
        get<T>(atom: { value: T }, key?: string) {
            if (atom === atoms.jS) return (key === draft || assigned ? id : null) as T;
            if (key === id && atom === atoms.Jv && assigned)
                return {
                    ...atoms.Jv.value,
                    later: {
                        parent: "reply",
                        message: { id: "later-turn", author: { role: "user" }, create_time: 40 },
                    },
                } as T;
            if (key === id && atom === atoms.Od && assigned) return "later" as T;
            return atom.value;
        },
        watch(observer) {
            watching = true;
            acknowledge = () => observer(scope);
            acknowledge();
            return () => {
                watching = false;
            };
        },
        set: undefined,
    };
    const signal = new AbortController().signal;
    const read = (alias: string) => waitForSubmittedCloudActivity(scope, atoms, id, alias, signal);
    assert.equal(await read(`local-chatgpt:${id}`), null);
    const first = read(draft);
    assert(watching);
    atoms.iU.value = null;
    acknowledge();
    assert.equal((await first)?.phase.state, "in_progress");
    assert.equal(watching, false);
    atoms.H.value = false;
    atoms.Od.value = "reply";
    assert.equal((await read(draft))?.phase.state, "review");
    assigned = true;
    delete scope.watch;
    assert.equal(await read(draft), null, "the temporary branch cannot hide a later turn");
});

test("a displayed later turn supersedes a cached terminal phase only after acknowledgement", () => {
    const { scope, atoms, id } = loadedTurn();
    const read = () => readLoadedCloudActivity(scope, atoms, id);
    assert.equal(read()?.phase.state, "review");
    const next = "00000000-0000-4000-8000-000000000003";
    Object.assign(atoms.Jv.value, {
        next: { parent: "reply", message: { id: next, author: { role: "user" }, create_time: 30 } },
    });
    atoms.Od.value = "next";
    atoms.H.value = true;
    atoms.iU.value = next;
    assert.equal(read(), null);
    atoms.iU.value = null;
    assert.equal(read()?.phase.state, "in_progress");
    assert.equal(read()?.turnId, next);
});

test("an assigned composer must still agree with the server branch before confirming a visible turn", async () => {
    const { id, prompt, atoms } = loadedTurn();
    const draft = `local-chatgpt:${prompt}`;
    const displayed = structuredClone(atoms);
    const scope: DesktopScope = {
        get<T>(atom: { value: T }, key?: string) {
            if (key === id) return atom.value;
            assert.equal(key, draft);
            const name = (Object.keys(atoms) as (keyof typeof atoms)[]).find(
                (name) => atoms[name] === atom,
            );
            assert(name);
            return displayed[name].value as T;
        },
        set: undefined,
    };
    const read = () => readLoadedCloudActivity(scope, atoms, id, undefined, draft);
    const hint = { turnId: prompt, terminal: true };
    const wait = () =>
        waitForLoadedCloudActivity(
            scope,
            atoms,
            id,
            hint,
            new AbortController().signal,
            true,
            draft,
        );
    assert.equal(read()?.phase.state, "review");
    assert.equal((await wait())?.phase.state, "review");
    displayed.iU.value = prompt;
    assert.equal(read(), null);
    displayed.iU.value = null;
    displayed.H.value = true;
    assert.equal(read(), null);
    displayed.H.value = false;
    displayed.Od.value = "prompt";
    assert.equal(read(), null);
    displayed.Od.value = "reply";
    displayed.Jv.value.reply.message.update_time++;
    assert.equal(read(), null);
    displayed.Jv.value.reply.message.update_time--;
    atoms.iU.value = prompt;
    assert.equal(read(), null);
    atoms.iU.value = null;
    displayed.jS.value = prompt;
    assert.equal(read(), null);
    assert.equal(await wait(), null);
});

test("background activity can veto stale permission without promoting uncorrelated trees to terminal authority", async () => {
    const { reconcileLoadedBranch } = await import("./cloud-loaded-activity.js");
    const { id, atoms, scope } = loadedTurn();
    const cached = readLoadedCloudActivity(scope, atoms, id);
    assert.ok(cached);
    assert.equal(reconcileLoadedBranch(undefined, cached), undefined);
    assert.equal(reconcileLoadedBranch(cached, null), null);
    const next = crypto.randomUUID();
    const running = {
        ...cached,
        turnId: next,
        ancestors: [cached.phase.turnId, "reply"],
        phase: {
            ...cached.phase,
            key: "next",
            turnId: next,
            at: 21,
            state: "in_progress" as const,
            terminal: false,
        },
    };
    assert.equal(reconcileLoadedBranch(cached, running), running);
    assert.equal(reconcileLoadedBranch(cached, { ...running, ancestors: [] }), null);
    assert.equal(reconcileLoadedBranch(running, cached), null);
});

test("an undated displayed candidate needs the same draft mapping and reads each branch once", () => {
    const { id, atoms } = loadedTurn();
    const draft = `local-chatgpt:${crypto.randomUUID()}`;
    const other = structuredClone(atoms.Jv.value);
    Object.assign(atoms.Jv.value.reply.message, { update_time: null });
    Object.assign(other.reply.message, { update_time: null });
    const calls: string[] = [];
    const reader = {
        get<T>(atom: { value: T }, key?: string) {
            if (atom === atoms.Jv) {
                calls.push(String(key));
                if (key === draft) return other as T;
            }
            return atom.value;
        },
    };
    assert.equal(readCurrentCloudActivity(reader, atoms, id, draft)?.pendingReply, "reply");
    assert.deepEqual(calls, [id, draft]);
    other.reply.message.id = "different";
    assert.equal(readCurrentCloudActivity(reader, atoms, id, draft), null);
    assert.equal(readLoadedCloudActivity(reader, atoms, id), null);
});

test("a hidden model context leaf beside the selected reply is not a second answer", () => {
    const { id, prompt, atoms, scope } = loadedTurn();
    const exchange = crypto.randomUUID();
    const hidden = crypto.randomUUID();
    const message = {
        id: hidden,
        author: { role: "assistant" },
        recipient: "all",
        status: "finished_successfully",
        end_turn: null,
        channel: null,
        content: { content_type: "model_editable_context" },
        metadata: {
            is_visually_hidden_from_conversation: true,
            parent_id: prompt,
            turn_exchange_id: exchange,
        },
    };
    const children = [hidden, "reply"];
    const branch = {
        [prompt]: {
            id: prompt,
            parent: null,
            children,
            message: { ...atoms.Jv.value.prompt.message, metadata: { turn_exchange_id: exchange } },
        },
        [hidden]: { id: hidden, parent: prompt, children: [], message },
        reply: { ...atoms.Jv.value.reply, id: "reply", parent: prompt, children: [] },
    };
    const read = (overrides: object = {}, node: object = {}) =>
        readCurrentCloudActivity(
            scope,
            {
                ...atoms,
                Jv: {
                    value: {
                        ...branch,
                        [hidden]: {
                            ...branch[hidden],
                            message: { ...message, ...overrides },
                            ...node,
                        },
                    },
                },
            },
            id,
        );
    assert.equal(read()?.phase?.state, "review");
    for (const invalid of [
        { content: { content_type: "text" } },
        { status: "in_progress" },
        { end_turn: true },
        { author: { role: "tool" } },
        { metadata: { ...message.metadata, trigger_async_ux: true } },
        { metadata: { ...message.metadata, is_visually_hidden_from_conversation: false } },
        { metadata: { ...message.metadata, parent_id: crypto.randomUUID() } },
        { metadata: { ...message.metadata, turn_exchange_id: crypto.randomUUID() } },
    ])
        assert.equal(read(invalid), null);
    assert.equal(read({}, { parent: "wrong" }), null);
    assert.equal(read({}, { children: ["reply"] }), null);
    children.push("other");
    assert.equal(read(), null);
});

function contextRole(index: number) {
    if (index === 6) return { role: "user", content_type: "user_editable_context" };
    if (index === 7) return { role: "assistant", content_type: "model_editable_context" };
    return { role: "system", content_type: "text" };
}

function linkedContextReader() {
    const { id, prompt, scope, atoms } = loadedTurn();
    const exchange = {
        turn_exchange_id: crypto.randomUUID(),
        turn_id: crypto.randomUUID(),
        request_id: crypto.randomUUID(),
    };
    const context = Array.from({ length: 11 }, () => crypto.randomUUID());
    const bridge = crypto.randomUUID();
    const branch = [...context, bridge];
    const hidden = branch.map((key, i) => {
        const { role, content_type } = contextRole(i);
        const parent_id = branch[i - 1] ?? prompt;
        return {
            id: key,
            parent: key === bridge ? prompt : parent_id,
            children: key === bridge ? ["reply"] : context.slice(i + 1, i + 2),
            message: {
                id: key,
                author: { role },
                content: { content_type },
                status: "finished_successfully",
                recipient: "all",
                channel: null,
                end_turn: role === "system" && i < 5 ? i < 4 : null,
                metadata: { ...exchange, parent_id, is_visually_hidden_from_conversation: true },
            },
        };
    });
    const entries = Object.fromEntries(hidden.map((row) => [row.id, row]));
    const branchRoot = {
        ...atoms.Jv.value.prompt,
        id: prompt,
        children: [context[0], bridge],
        message: { ...atoms.Jv.value.prompt.message, metadata: exchange },
    };
    const reply = { ...atoms.Jv.value.reply, id: "reply", children: [], parent: bridge };
    function read(index?: number, fields: object = {}, metadata: object = {}, node: object = {}) {
        const changed = index === undefined ? undefined : hidden.at(index);
        const update = changed
            ? {
                  [changed.id]: {
                      ...changed,
                      ...node,
                      message: {
                          ...changed.message,
                          ...fields,
                          metadata: { ...changed.message.metadata, ...metadata },
                      },
                  },
              }
            : {};
        return readLoadedCloudActivity(
            scope,
            { ...atoms, Jv: { value: { [prompt]: branchRoot, ...entries, ...update, reply } } },
            id,
        );
    }
    return { read, context, prompt };
}

test("a Work reply points back to the end of its separate native context chain", () => {
    const { read, context, prompt } = linkedContextReader();
    assert.equal(read()?.phase?.state, "review");
    for (const i of [0, 6, 7, 10, -1]) {
        for (const metadata of [
            { turn_id: crypto.randomUUID() },
            { request_id: crypto.randomUUID() },
            { turn_exchange_id: crypto.randomUUID() },
            { parent_id: crypto.randomUUID() },
            { is_visually_hidden_from_conversation: false },
            { trigger_async_ux: true },
        ])
            assert.equal(read(i, {}, metadata), null);
        assert.equal(read(i, { author: { role: "tool" } }), null);
        assert.equal(read(i, { status: "in_progress" }), null);
        assert.equal(read(i, { recipient: "tool" }), null);
        assert.equal(read(i, { channel: "final" }), null);
        assert.equal(read(i, {}, {}, { parent: "unrelated" }), null);
        assert.equal(read(i, {}, {}, { children: ["other", "reply"] }), null);
    }
    assert.equal(read(7, { content: { content_type: "text" } }), null);
    assert.equal(read(7, { end_turn: true }), null);
    assert.equal(read(10, {}, {}, { children: [context[0]] }), null);
    assert.equal(read(-1, {}, { parent_id: prompt }), null);
});

test("a direct selected Work output may continue a hidden context chain with its own output turn", () => {
    const { id, prompt, scope, atoms } = loadedTurn();
    const exchange = {
        turn_id: crypto.randomUUID(),
        request_id: crypto.randomUUID(),
        turn_exchange_id: crypto.randomUUID(),
    };
    const context = crypto.randomUUID(),
        last = crypto.randomUUID(),
        reply = crypto.randomUUID();
    function hidden(
        key: string,
        parent: string,
        children: string[],
        role: string,
        content_type: string,
    ) {
        return {
            id: key,
            parent,
            children,
            message: {
                id: key,
                author: { role },
                recipient: "all",
                channel: null,
                status: "finished_successfully",
                end_turn: null,
                content: { content_type },
                metadata: {
                    ...exchange,
                    is_visually_hidden_from_conversation: true,
                    parent_id: parent,
                },
            },
        };
    }
    const head = {
        id: prompt,
        parent: null,
        children: [context, reply],
        message: { ...atoms.Jv.value.prompt.message, metadata: exchange },
    };
    const first = hidden(context, prompt, [last], "assistant", "model_editable_context");
    const tail = hidden(last, context, [], "system", "text");
    const selected = {
        id: reply,
        parent: prompt,
        children: [],
        message: {
            ...atoms.Jv.value.reply.message,
            id: reply,
            recipient: "all",
            channel: "final",
            content: { content_type: "text", parts: ["answer"] },
            metadata: { ...exchange, turn_id: crypto.randomUUID(), parent_id: last },
        },
    };
    const read = (meta: object = {}, fields: object = {}) => {
        const output = {
            ...selected,
            message: {
                ...selected.message,
                ...fields,
                metadata: { ...selected.message.metadata, ...meta },
            },
        };
        const value = { [prompt]: head, [context]: first, [last]: tail, [reply]: output };
        return readLoadedCloudActivity(
            scope,
            { ...atoms, Jv: { value }, Od: { value: reply } },
            id,
        );
    };
    assert.equal(read()?.phase?.state, "review");
    for (const metadata of [
        { request_id: crypto.randomUUID() },
        { turn_exchange_id: crypto.randomUUID() },
        { turn_id: null },
        { parent_id: context },
        { parent_id: prompt },
    ])
        assert.equal(read(metadata), null);
    assert.equal(read({}, { author: { role: "tool" } }), null);
    tail.message.metadata.turn_id = crypto.randomUUID();
    assert.equal(read(), null);
});
