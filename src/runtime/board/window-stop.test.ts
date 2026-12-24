import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate as next } from "node:timers/promises";
import { createDesktopConnection } from "../../extensions/desktop/connection.js";
import { accountKey, isThreadId, localHostId } from "../../extensions/desktop/identity.js";
import { sha256Hex } from "../../extensions/encoding.js";
import { createWindowStops, stopButtonThread } from "./window-stop.js";

const rawId = "00000000-0000-4000-8000-000000000001";
const threadId = isThreadId(rawId) ? rawId : assert.fail("invalid thread");
const turn = "00000000-0000-4000-8000-000000000002";
const client = "00000000-0000-4000-8000-000000000003";
const owner = { accountId: "account", userId: "user" };

async function fixture(context: TestContext) {
    context.mock.timers.enable({ apis: ["setTimeout"] });
    const controller = new AbortController();
    context.after(() => controller.abort());
    const accountScope = await sha256Hex(accountKey(owner));
    const state = {
        client,
        owner,
        accountScope,
        liveTurn: turn,
        interruptedTurn: "",
        listed: true,
        recheck: async () => {},
        marker: "running",
        receipts: [] as string[],
        reads: 0,
        checks: 0,
        final: "",
    };
    const desktop = createDesktopConnection(
        {
            bootstrap: () => null,
            sidebar: async () => ({ ...state.owner, sections: [] }),
            windowRpc: () => async () => [{ hostId: "local", client: state.client }],
            send: async () => assert.fail("the observer cannot submit an operation"),
        },
        controller.signal,
    );
    await desktop.discoverHosts();
    const observation = createWindowStops(
        desktop,
        {
            accountScope: () => state.accountScope,
            recheck: () => state.recheck(),
            target: () =>
                state.listed
                    ? {
                          card: {
                              id: threadId,
                              threadId,
                              hostId: localHostId,
                              accountScope: state.accountScope,
                          },
                          ...(state.liveTurn && { liveTurn: state.liveTurn }),
                          ...(state.interruptedTurn && { interruptedTurn: state.interruptedTurn }),
                      }
                    : undefined,
            async read(probe) {
                assert.deepEqual(probe, {
                    kind: "read-user-stop",
                    clickedAt: 42,
                    client,
                    hostId: "local",
                    threadId,
                    turnId: turn,
                });
                state.reads++;
                return state.reads >= 2 && state.final ? state.final : state.marker;
            },
            receipt: (connection, thread, turnId) =>
                state.receipts.push(`${connection.hostId}/${thread}/${turnId}`),
            async reconcile() {
                state.checks++;
            },
        },
        controller.signal,
    );
    const tick = async () => {
        context.mock.timers.tick(5000);
        await next();
        await next();
    };
    return { state, controller, desktop, observation, tick };
}

test("native stop attribution requires a fresh user marker and the same live client", async (context) => {
    const { state, observation, tick } = await fixture(context);
    const result = observation.check(threadId, 42);
    await next();
    state.marker = "interrupted";
    await tick();
    assert.deepEqual(state.receipts, []);
    state.marker = "user-stop";
    await tick();
    await result;
    assert.deepEqual(state.receipts, [`local/${threadId}/${turn}`]);
});

test("a stop already acknowledged at the first read still requires two matching reads", async (context) => {
    const { state, observation, tick } = await fixture(context);
    const pending = observation.check(threadId, 42);
    state.marker = "user-stop";
    await tick();
    await pending;
    assert.equal(state.reads, 2);
    assert.equal(state.checks, 1);
    assert.deepEqual(state.receipts, [`local/${threadId}/${turn}`]);
});

test("missing execution evidence cannot prove a user stop", async (context) => {
    const { state, observation, tick } = await fixture(context);
    state.liveTurn = "";
    state.marker = "user-stop";
    await observation.check(threadId, 42);
    await tick();
    assert.equal(state.reads, 0);
    assert.deepEqual(state.receipts, []);
});

for (const change of [
    "account",
    "scope",
    "turn",
    "client",
    "clear",
    "abort",
    "expired",
    "revoked",
]) {
    test(`a native stop receipt is discarded after ${change}`, async (context) => {
        const { state, controller, desktop, observation, tick } = await fixture(context);
        const result = observation.check(threadId, 42);
        await next();
        if (change === "client") {
            state.client = crypto.randomUUID();
            await desktop.discoverHosts();
        }
        if (change === "account") state.owner = { ...owner, userId: "another" };
        if (change === "scope") state.accountScope = "another";
        if (change === "turn") state.liveTurn = crypto.randomUUID();
        if (change === "revoked") state.final = "interrupted";
        if (change === "clear") observation.clear();
        if (change === "abort") controller.abort();
        if (change === "expired") for (let i = 0; i < 12; i++) await tick();
        state.marker = "user-stop";
        await tick();
        await result;
        assert.deepEqual(state.receipts, []);
        assert.equal(state.checks, 0);
        if (change === "clear" || change === "abort") assert.equal(state.reads, 0);
    });
}

for (const listed of [true, false])
    test(`a stop before first active-turn refresh still requires the same trusted click (listed=${listed})`, async (context) => {
        const { state, observation, tick } = await fixture(context);
        state.liveTurn = "";
        state.listed = listed;
        state.marker = "user-stop";
        state.recheck = async () => {
            state.listed = true;
            state.interruptedTurn = turn;
        };
        const result = observation.check(threadId, 42);
        await next();
        await tick();
        await result;
        assert.equal(state.reads, 2);
        assert.deepEqual(state.receipts, [`local/${threadId}/${turn}`]);
    });

for (const cause of ["clear", "scope", "unlisted", "missing-click", "terminal-changed"])
    test(`a delayed stop lookup rejects ${cause}`, async (context) => {
        const { state, observation, tick } = await fixture(context);
        state.liveTurn = "";
        state.marker = cause === "missing-click" ? "interrupted" : "user-stop";
        state.recheck = async () => {
            state.interruptedTurn = turn;
            if (cause === "scope") state.accountScope = "other";
            if (cause === "clear") observation.clear();
            if (cause === "unlisted") state.listed = false;
        };
        const result = observation.check(threadId, 42);
        await next();
        if (cause === "terminal-changed") state.interruptedTurn = crypto.randomUUID();
        for (let i = 0; i < 8; i++) await tick();
        await result;
        assert.deepEqual(state.receipts, []);
    });

function control(label: string | null, ids = [threadId]) {
    const timeline = {
        closest: (selector: string) => selector === '[data-app-shell-active-page="true"]',
        querySelectorAll: () => ids.map((id) => ({ getAttribute: () => id })),
    };
    return {
        disabled: false,
        getAttribute: (name: string) => (name === "aria-label" ? label : null),
        checkVisibility: () => true,
        closest: (selector: string) =>
            selector === "[data-app-action-timeline-scroll]" ||
            selector ===
                "[data-thread-find-composer] [data-codex-composer-root] [data-composer-trailing-controls]"
                ? timeline
                : null,
    } as unknown as HTMLButtonElement;
}

test("the local stop observer requires an exact native label on one visible composer", () => {
    for (const label of ["Stop", "Stop response", "Interrupt", "停止", "中断", "停止响应"])
        assert.equal(stopButtonThread(control(label)), threadId);
    for (const label of [null, "停止录音", "Stop recording", "Stop generating", "发送", "Send"])
        assert.equal(stopButtonThread(control(label)), undefined);
    for (const button of [
        control("Stop", []),
        control("停止", [threadId, threadId]),
        Object.assign(control("Stop"), { disabled: true }),
        Object.assign(control("停止"), { checkVisibility: () => false }),
        Object.assign(control("停止"), { closest: () => null }),
    ])
        assert.equal(stopButtonThread(button), undefined);
});
