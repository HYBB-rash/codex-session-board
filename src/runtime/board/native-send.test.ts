import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { createDesktopConnection } from "../../extensions/desktop/connection.js";
import { hostId, isThreadId, localHostId } from "../../extensions/desktop/identity.js";
import { createNativeSends } from "./native-send.js";

const thread = "00000000-0000-4000-8000-000000000001";
const sideChat = "00000000-0000-4000-8000-000000000002";
const remote = hostId("remote-ssh-machine");
assert(remote);
const threadId = isThreadId(thread) ? thread : assert.fail("invalid fixture thread");

function fixture(t: TestContext) {
    const lifetime = new AbortController();
    t.after(() => lifetime.abort());
    const desktop = createDesktopConnection(
        {
            bootstrap: () => ({ catalogHostIds: [localHostId, remote] }),
            send: async () => {},
            sidebar: async () => {},
        },
        lifetime.signal,
    );
    desktop.knownHosts();
    const card = {
        id: thread,
        threadId,
        hostId: localHostId,
        accountScope: "first",
        state: "review" as const,
        inputVersion: 1,
        sectionVersion: "original",
    };
    let phase = JSON.stringify(["old", "review", []]);
    let state = "review";
    let changes = 0;
    const sends = createNativeSends(
        desktop,
        {
            target: (host, id) =>
                host === localHostId && id === thread ? { card, phaseKey: phase } : undefined,
            async refresh() {},
            changed: () => changes++,
        },
        lifetime.signal,
    );
    function send(id: string, threadId = thread, clientUserMessageId = id) {
        sends.outgoing({
            type: "mcp-request",
            hostId: localHostId,
            request: {
                method: "turn/start",
                id,
                params: { threadId, input: [{ type: "text" }], clientUserMessageId },
            },
        });
    }
    function receive(packet: object) {
        const native = { hostId: localHostId, ...packet };
        desktop.receive(native);
        sends.receive(native);
    }
    return {
        card,
        send,
        receive,
        observe(turnId: string, nextState: string) {
            phase = JSON.stringify([turnId, nextState, []]);
            state = nextState;
        },
        state: () =>
            sends.project({ accountScope: card.accountScope, sessions: [{ ...card, state }] })
                .sessions[0]?.state,
        changes: () => changes,
    };
}

test("a native send updates the card on dispatch and rolls back only its matching rejection", (t) => {
    const board = fixture(t);
    board.send("send", sideChat);
    assert.equal(board.state(), "review");
    board.send("send");
    board.send("send");
    assert.equal(board.state(), "in_progress");
    assert.equal(board.changes(), 1);
    const rejection = { type: "mcp-response", message: { id: "send", error: { code: -32602 } } };
    board.receive({ ...rejection, hostId: remote });
    assert.equal(board.state(), "in_progress");
    board.receive(rejection);
    assert.equal(board.state(), "review");
    assert.equal(board.changes(), 2);
    board.receive(rejection);
    assert.equal(board.changes(), 2);
});

test("old replies and unmatched turns do not supersede a newer native send", (t) => {
    const board = fixture(t);
    board.send("older");
    board.send("newer");
    board.receive({
        type: "mcp-response",
        message: { id: "older", error: { code: -32602 } },
    });
    board.receive({
        type: "mcp-notification",
        method: "turn/completed",
        params: { threadId: thread, turn: { id: "old" } },
    });
    board.observe("old", "blocked");
    assert.equal(board.state(), "in_progress");
    board.receive({
        type: "mcp-response",
        message: { id: "newer", result: { turn: { id: "new" } } },
    });
    assert.equal(board.state(), "in_progress");
    board.observe("new", "review");
    assert.equal(board.state(), "review");
    board.observe("later", "blocked");
    assert.equal(board.state(), "blocked");
});

test("matching native user-message events confirm a send even before the RPC reply", (t) => {
    const board = fixture(t);
    board.send("send", thread, "message");
    board.receive({
        type: "mcp-notification",
        method: "item/started",
        params: {
            threadId: thread,
            turnId: "accepted",
            item: { type: "userMessage", clientId: "message" },
        },
    });
    board.receive({
        type: "mcp-response",
        message: { id: "send", error: { code: -32602 } },
    });
    assert.equal(board.state(), "in_progress");
    board.observe("accepted", "blocked");
    assert.equal(board.state(), "blocked");
});

test("account changes and host reconnects invalidate old send attempts", (t) => {
    const board = fixture(t);
    board.send("first");
    board.card.accountScope = "second";
    assert.equal(board.state(), "review");
    board.card.accountScope = "first";
    assert.equal(board.state(), "review");
    board.send("second");
    assert.equal(board.state(), "in_progress");
    board.receive({ type: "codex-app-server-connection-changed", state: "disconnected" });
    board.receive({ type: "codex-app-server-connection-changed", state: "connected" });
    assert.equal(board.state(), "review");
});

test("a user stop requires a direct native action and matching live route, turn and receipt", (t) => {
    const life = new AbortController();
    t.after(() => life.abort());
    const desktop = createDesktopConnection(
        {
            bootstrap: () => ({ catalogHostIds: [localHostId, remote] }),
            send: async () => {},
            sidebar: async () => {},
        },
        life.signal,
    );
    desktop.knownHosts();
    const card = { id: thread, threadId, hostId: localHostId, accountScope: "first" };
    const stops: string[] = [];
    const sends = createNativeSends(
        desktop,
        {
            target: () => ({ card, liveTurn: "held" }),
            stopReceipt: ({ hostId }, thread, turn) => stops.push([hostId, thread, turn].join("/")),
            changed() {},
            async refresh() {},
        },
        life.signal,
    );
    const stop = (id: string, trusted = true, turnId = "held") =>
        sends.outgoing(
            {
                type: "mcp-request",
                hostId: localHostId,
                request: { id, method: "turn/interrupt", params: { threadId, turnId } },
            },
            trusted,
        );
    const reply = (id: string, hostId = localHostId, error?: string) =>
        sends.receive({ type: "mcp-response", hostId, message: { id, result: {}, error } });
    stop("other", false);
    reply("other");
    stop("old", true, "earlier");
    reply("old");
    stop("error");
    reply("error", localHostId, "denied");
    stop("disconnect");
    for (const state of ["disconnected", "connected"])
        desktop.receive({
            type: "codex-app-server-connection-changed",
            hostId: localHostId,
            state,
        });
    reply("disconnect");
    stop("confirmed");
    reply("confirmed", remote);
    assert.deepEqual(stops, []);
    reply("confirmed");
    reply("confirmed");
    assert.deepEqual(stops, [`local/${thread}/held`]);
    stop("retired");
    sends.clear();
    reply("retired");
    assert.equal(stops.length, 1);
});
