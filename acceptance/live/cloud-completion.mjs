import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import {
    cloudArchiveSelection,
    validateCloudChange,
} from "../../dist/extensions/desktop/cloud-mutation.js";
import { createDesktopConnection } from "../../dist/extensions/desktop/connection.js";
import { accountKey, encodeCloudCardId } from "../../dist/extensions/desktop/identity.js";
import { desktopWorldSource } from "../../dist/extensions/desktop/world-source.js";
import { createBoardAuthority } from "../../dist/runtime/board/authority/ports/host.js";
import { createCloudBoard } from "../../dist/runtime/board/authority/ports/window.js";
import {
    cloudWorkspaceScope,
    saveCloudWorkspace,
} from "../../dist/runtime/board/authority/storage.js";
import { connect, model, seedIdentity, targets, until } from "./composer/native-composer-cdp.mjs";

async function prepare(account) {
    const entry = document.querySelector('script[type=module][src*="/assets/348410."]');
    const load = (await import(entry.src)).__webpack_require__;
    const current = typeof load("iDH4").l === "function";
    const scope = (current ? load("iDH4").l() : load("iDH4").lv()).scope;
    const hostId = `chatgpt:${account.accountId}:${account.userId}`;
    function atomsFor(id, names) {
        const mod = load(id);
        return Object.fromEntries(
            Object.entries(names).map(([key, name]) => {
                const value = mod[current ? name : key];
                if (!value) throw Error(`Missing native fixture field ${id}.${key}`);
                return [key, value];
            }),
        );
    }
    const atoms = atomsFor("Kktf", {
        jS: "C",
        fl: "f",
        xG: "N",
        mD: "Y",
        Jv: "a",
        Od: "v",
        H: "cK",
        iU: "R",
        uh: "u",
        zn: "S",
        fY: "YK",
        LT: "q4",
        i4: "i",
        rG: "K",
        F1: "Wf",
        r4: "r",
        Wb: "W",
        HZ: "H",
        gh: "d",
    });
    const messages = atomsFor("p0Ph", {
        Q8: "Q",
        f4: "y",
        wb: "w",
        Zv: "J",
        pG: "p",
        Dm: "D",
        MS: "M",
    });
    const { R1 } = atomsFor("PFzG", { R1: "R" });
    const { g4 } = atomsFor("CTBG", { g4: "P" });
    const { SY } = atomsFor("bGxe", { SY: "S" });
    const submit = load(current ? "mDkL" : "zPtK").S;
    const lab = {
        load,
        scope,
        atoms,
        messages,
        attempt: R1,
        trail: g4,
        cancel: SY,
        submit,
        revision: 0,
        hostId,
    };
    scope.get(load(current ? "HNP0" : "xbQv").e).startCompletionStream = async (options) => {
        const requestId = crypto.randomUUID();
        lab.stream = { requestId, options };
        options.onRequestStart("stream_post");
        return { streamRequestId: requestId };
    };
    const catalog = {
        async readStatus() {
            return { hosts: [{ hostId, revision: lab.revision, isComplete: true }] };
        },
        async readPage(input) {
            if (input.hostId !== hostId || input.sourceHistory !== false)
                throw Error("Unexpected directory read");
            return { entries: [lab.row], nextCursor: null };
        },
    };
    Object.defineProperty(load("GaA7").appServices, "localThreadCatalog", {
        value: catalog,
        configurable: true,
    });
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    window.lab = lab;
}

function reset(origin) {
    const { lab } = window;
    const id = crypto.randomUUID(),
        parent = crypto.randomUUID();
    lab.revision++;
    lab.row = {
        threadId: id,
        conversationOrigin: origin,
        sourceUpdatedAt: 20,
        hostId: lab.hostId,
        sourceKind: "chatgpt",
        displayTitle: "fixture",
    };
    const set = (key, value) => lab.scope.set(lab.messages[key], id, value);
    set("Q8", true);
    set("f4", origin);
    set("wb", { [parent]: { id: parent, parent: null, children: [], message: null } });
    set("Zv", parent);
    set("pG", false);
    lab.get = (key) => lab.scope.get(lab.atoms[key], id);
    lab.status = (key) => lab.scope.get(lab.messages[key], id);
    lab.message = (role, prior, done) => ({
        id: crypto.randomUUID(),
        author: { role },
        metadata: {
            parent_id: prior,
            ...(done ? { is_complete: true, finish_details: { type: "stop" } } : {}),
        },
        status: done || role === "user" ? "finished_successfully" : "in_progress",
        recipient: "all",
        channel: role === "user" ? null : "final",
        end_turn: done,
        create_time: Date.now() / 1000,
        update_time: null,
        content: { content_type: "text", parts: ["fixture reply"] },
    });
    return id;
}

async function start({ mode, round }) {
    const { lab } = window;
    const { scope, row, get, status } = lab;
    const repeat = round && ["retry", "regenerate"].includes(mode);
    const message = repeat ? lab.input : lab.message("user", get("Od"), null);
    lab.input = message;
    const args = {
        message,
        conversationId: row.threadId,
        conversationOrigin: row.conversationOrigin,
        parentMessageId: message.metadata.parent_id,
        userInitiated: true,
    };
    if (repeat && mode === "regenerate") {
        delete args.message;
        args.regenerateFromMessageId = message.id;
        args.regeneration = { message };
    }
    const result = await lab.submit(scope, args);
    const { requestId, options } = lab.stream;
    const bound =
        get("LT") === requestId &&
        result.streamRequestId === requestId &&
        get("fY")?.promptMessageId === message.id &&
        get("fY")?.requestId === message.id;
    lab.event = (update, isInputMessage = false) =>
        options.onDecodedEvent({
            event: { requestId },
            payload: {},
            update: { conversationId: row.threadId, ...update },
            isInputMessage,
        });
    options.onResponse({ headers: new Headers(), isEventStream: true, status: 200, requestId });
    lab.event({ type: "message", message }, true);
    return {
        bound,
        accepted: status("Dm")[message.id]?.isOptimistic === false,
        input: message.id,
        request: requestId,
        previous: status("MS"),
    };
}

function finish(mode) {
    const { lab } = window;
    const { input, event, get, scope, row, status } = lab;
    const { requestId, options } = lab.stream;
    const answer = lab.message("assistant", input.id, true);
    if (mode === "sparse") {
        delete answer.metadata.is_complete;
        delete answer.metadata.finish_details;
        delete answer.update_time;
    }
    if (mode === "dated" || mode === "failure") answer.update_time = Date.now() / 1000;
    if (mode === "failure")
        answer.metadata.finish_details = { type: "interrupted", reason: "server_error" };
    if (mode === "same-message")
        event({
            type: "message",
            message: {
                ...answer,
                end_turn: false,
                status: "in_progress",
                metadata: { parent_id: input.id },
            },
        });
    if (mode === "input")
        answer.metadata.codex_request_user_input_async = {
            item_id: crypto.randomUUID(),
            questions: [{ title: "Which?", options: ["A", "B"] }],
        };
    if (mode === "approve") {
        answer.author = { role: "tool", name: "api_tool.call_tool" };
        answer.recipient = "assistant";
        answer.channel = "commentary";
        answer.metadata.jit_plugin_data = {
            from_server: {
                type: "confirm_action",
                body: {
                    actions: [],
                    codex_mcp_elicitation: { kind: "mcpToolCall", status: "pending" },
                },
            },
        };
    }
    event({ type: "message", message: answer });
    if (mode === "handoff") event({ type: "async-status", asyncStatus: 7 });
    if (mode === "subsequent")
        event({ type: "message", message: lab.message("assistant", answer.id, false) });
    if (mode === "cancel") {
        lab.cancel(scope, row.threadId);
        options.onComplete({ requestId, reason: "aborted" });
    } else {
        if (mode !== "nomarker") event({ type: "complete" });
        options.onComplete({ requestId, reason: "done" });
    }
    const receipt =
        get("rG")?.streamRequestId === requestId &&
        get("i4")?.requestId === requestId &&
        status("MS") === requestId;
    return {
        reply: answer.id,
        receipt,
        selected: get("Od") === answer.id,
        end: get("rG")?.status,
        result: get("i4")?.result,
        busy: get("xG"),
        active: get("H"),
        children: get("Jv")[input.id]?.children.length,
    };
}

function boardReader(app, owner, options = {}) {
    const root = options.ledger ?? mkdtempSync(join(process.env.HOME, "ledger-"));
    const accountScope = cloudWorkspaceScope(accountKey(owner));
    saveCloudWorkspace(root, accountScope, true);
    let writes = 0,
        reads = 0,
        published = 0;
    const { cloud, storage } = createBoardAuthority(root, "desktop", {
        confirmation() {},
        recordsChanged() {
            writes++;
        },
    });
    const document = {};
    const access = storage.get("codex-enhancer:cloud-board-records");
    const load = () => access(async () => owner, accountScope, undefined, document);
    let dispatches = 0;
    const desktop = createDesktopConnection({
        bootstrap: () => null,
        async send() {
            assert.fail();
        },
        async sidebar(command) {
            if (command.action === "change") {
                const actual = await app.evaluate(
                    desktopWorldSource({ kind: "cloud", action: "read", ...owner, id: command.id }),
                );
                assert.equal(
                    validateCloudChange(command.change, actual),
                    undefined,
                    JSON.stringify([command.change.turn, cloudArchiveSelection(actual)]),
                );
                dispatches++;
                return { status: "rejected", message: "fixture dispatch" };
            }
            return cloud.desktop(
                command,
                async (script) => {
                    if (command.kind === "context") return owner;
                    if (command.action !== "observed-blocker") {
                        assert.equal(command.action, "client-directory");
                        reads++;
                    }
                    return app.evaluate(script);
                },
                document,
            );
        },
    });
    const watch = options.watch ?? crypto.randomUUID();
    const board = createCloudBoard(desktop, {
        watch,
        owner: () => ({ ...owner, accountScope }),
        load,
        save: () => assert.fail(),
        published: () => published++,
    });
    async function tryArchive(card) {
        const before = dispatches;
        const request = board.changeConversation(
            card,
            {
                kind: "archive",
                archived: true,
                updatedAt: card.updatedAt,
                turn: card.cloudArchiveTurn,
            },
            crypto.randomUUID(),
        );
        if (card.canArchive) await request;
        else await assert.rejects(request, /会话已变更/);
        assert.equal(dispatches - before, Number(card.canArchive));
        return dispatches > before;
    }
    options.onWatch?.({
        watch,
        blocker: (id) => desktop.cloud({ action: "observed-blocker", id, watch }, owner),
        saved: async (id) => (await load())[encodeCloudCardId(accountScope, id)],
    });
    return async (id, attempt = true) => {
        const base = {
            accountScope,
            sessions: [],
            states: { review: "Review", in_progress: "Running", blocked: "Blocked" },
        };
        const view = await board.snapshot(base, true, true);
        const key = encodeCloudCardId(accountScope, id);
        const card = view.sessions.find((c) => c.id === key);
        assert(card, JSON.stringify(view.cloudIssues));
        const record = (await load())[key];
        assert.equal(card.version, record?.version ?? 0);
        const dispatch = attempt && (await tryArchive(card));
        return {
            ...(options.ledger && {
                terminal: record?.execution?.terminal,
                handoff: record?.cloudHandoffTurn,
                requests: record?.cloudRequests?.length,
            }),
            state: card.state,
            execution: card.cloudExecution,
            manual: card.manual,
            version: card.version,
            archive: card.canArchive,
            dispatch,
            turn: record?.execution?.turnId,
            key: record?.execution?.key,
            at: record?.execution?.at,
            inputVersion: record?.inputVersion,
            caption: card.cloudStatus,
            reads,
            writes,
            published,
        };
    };
}

function expectedState(mode, round, origin) {
    if (origin && mode === "subsequent") return "in_progress";
    if (round && mode !== "two") return undefined;
    if (["input", "approve", "failure"].includes(mode)) return "blocked";
    if (["handoff", "cancel", "nomarker", "subsequent"].includes(mode)) return undefined;
    return "review";
}

function supplyTime(viaDetail) {
    const { scope, get, row, messages } = window.lab;
    const id = row.threadId;
    const current_node = get("Od");
    const mapping = structuredClone(get("Jv"));
    const at = mapping[current_node].message.update_time ?? Date.now() / 1000;
    mapping[current_node].message.update_time = at;
    if (viaDetail)
        scope.queryClient.setQueryData(["chatgpt-conversation", id], {
            conversation_id: id,
            conversation_origin: row.conversationOrigin,
            is_archived: false,
            update_time: row.sourceUpdatedAt,
            current_node,
            mapping,
        });
    else scope.set(messages.wb, id, mapping);
    return at;
}

async function backfill(app, read, sample) {
    const { id, after } = sample;
    const supplied = await app.call(supplyTime, false);
    const dated = await read(id);
    const repeat = await read(id);
    assert.equal(after.at, null);
    assert.equal(dated.at, supplied);
    assert.equal(dated.key, after.key);
    assert.equal(dated.inputVersion, after.inputVersion);
    assert.equal(dated.version, after.version + 1);
    assert.equal(dated.caption, "本轮已结束");
    assert(dated.archive && dated.dispatch);
    assert.equal(repeat.published, dated.published);
    assert.equal(repeat.writes, dated.writes);
    sample.dated = dated;
}

function verifySample(result, expected, repeat) {
    const { running, after, id, mode, input, reply, active, selected, duplicate } = result;
    assert.equal(after.execution, expected, JSON.stringify(result));
    assert.equal(after.archive, true, JSON.stringify(result));
    assert.equal(after.dispatch, true, JSON.stringify(result));
    assert.equal(repeat.writes, after.writes, id);
    assert.equal(duplicate, 0);
    assert.equal(after.manual, false);
    if (!expected) return;
    assert.equal(running, "in_progress");
    assert.equal(after.turn, input);
    if (expected !== "in_progress") assert(after.key.includes(reply));
    else assert(active && !selected);
    assert.equal(after.state, expected);
    if (expected === "review") assert.equal(after.caption, "本轮已结束");
}

async function sample(app, read, origin, mode) {
    const id = await app.call(reset, origin);
    let previous = await read(id);
    const rounds = ["two", "retry", "regenerate"].includes(mode) ? 2 : 1;
    const results = [];
    let last;
    for (let round = 0; round < rounds; round++) {
        const first = await app.call(start, { mode, round });
        assert(first.bound && first.accepted, JSON.stringify(first));
        if (last) assert.notEqual(last.request, first.request);
        const running = await read(id);
        const began = Date.now();
        const end = await app.call(finish, mode);
        let after = await read(id);
        if (!after.execution) {
            if (mode === "detail") await app.call(supplyTime, true);
            else await sleep(1050);
            after = await read(id);
        }
        const latency = Date.now() - began;
        const repeat = await read(id);
        const expected = expectedState(mode, round, origin);
        const result = {
            origin,
            mode,
            round,
            id,
            ...first,
            ...end,
            running: running.execution,
            after,
            latency,
            reads: after.reads - previous.reads,
            duplicate: repeat.published - after.published,
        };
        results.push(result);
        verifySample(result, expected, repeat);
        if (mode === "backfill") await backfill(app, read, result);
        previous = repeat;
        last = first;
    }
    return results;
}

export { boardReader, prepare, reset, start, supplyTime };

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    const app = connect(await until(async () => (await targets())[0], "renderer"));
    try {
        const owner = await seedIdentity(app);
        await app.call(prepare, owner);
        const read = boardReader(app, owner);
        for (const origin of [null, "tpp"])
            for (const mode of [
                "sparse",
                "two",
                "dated",
                "detail",
                "backfill",
                "failure",
                "same-message",
                "retry",
                "regenerate",
                "input",
                "approve",
                "handoff",
                "cancel",
                "nomarker",
                "subsequent",
            ]) {
                const samples = await sample(app, read, origin, mode);
                console.log(JSON.stringify({ local: "synthetic-completion", samples }));
            }
    } finally {
        app.close();
        model.close();
        model.closeAllConnections();
    }
}
