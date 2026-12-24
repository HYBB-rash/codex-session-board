import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256Hex } from "../encoding.js";
import { accountKey } from "./identity.js";
import type { DesktopModules } from "./native-modules.js";
import { bindDictation, type Dictate } from "./sticky-dictation.js";

const build = "26.1215.41732";
const signedIn = {
    authMethod: "chatgpt",
    authLoading: false,
    accountLoading: false,
    hasChatGptToken: true,
    userId: "u",
    authenticatedAccountId: "workspace",
    accountId: "workspace",
};

async function fixture(version = build, scopeOverride?: string) {
    const values = new Map<string, unknown>([
        ["user", "u"],
        ["auth", signedIn],
        ["account", "workspace"],
        ["voice", { isCapable: true }],
    ]);
    const watchers = new Set<() => void>();
    const scope = {
        get: (key: string, options?: { name: string }) => {
            if (key === "voice") assert.equal(options?.name, "dictation.composer");
            return values.get(key);
        },
        watch(check: (scope: unknown) => void) {
            const run = () => check(scope);
            watchers.add(run);
            run();
            return () => watchers.delete(run);
        },
    };
    const binding = { scope, abortController: new AbortController() };
    const calls: string[] = [];
    let stop: () => void = () => assert.fail("not recording");
    let preview: (value: string) => void = () => assert.fail("not started");
    const state = {
        free: true,
        bound: true,
        firstFrame: Promise.resolve(),
        ambiguous: false,
    };
    let requestStop: () => void;

    function Recorder(this: { streamingStart: Promise<void> }) {
        this.streamingStart = state.firstFrame;
    }
    Object.assign(Recorder.prototype, {
        async takeOver(ifFree: boolean) {
            assert.equal(ifFree, true);
            calls.push("claim");
            return state.free;
        },
        prepareStreaming(
            surface: string,
            context: unknown,
            update: typeof preview,
            options: { onStopRequested(): void },
        ) {
            assert.equal(surface, "composer");
            assert.equal(context, undefined);
            preview = update;
            requestStop = options.onStopRequested;
        },
        async start() {
            calls.push("start");
            return { getTracks: () => [] };
        },
        async finish(options?: { finalizePendingCapture?: boolean }) {
            calls.push(options?.finalizePendingCapture ? "flush" : "finish");
            return "等周五";
        },
        dispose() {
            calls.push("dispose");
        },
    });
    const entries = {
        k7mz: ["acquireBeforeActivation prepareStreaming( streamingStart", { X: Recorder }],
        iDH4: ["getManagerForHost", { l: () => binding }],
        ChYf: ["dictation.composer", { G: "voice" }],
        GaA7: [
            "setAppServices",
            {
                appServices: {
                    dictationStreaming: { connect() {} },
                    realtimeVoice: { acquireMicrophone() {} },
                },
            },
        ],
        SPnB: [
            "chatGptAuthenticatedAccountId$ chatGptAuthenticatedUserId$",
            {
                P: "auth",
                chatGptAuthenticatedUserId$: "user",
                chatGptAuthenticatedAccountId$: "account",
            },
        ],
    } as const;
    const loader = Object.assign(() => assert.fail("unexpected module initialization"), {
        m: Object.fromEntries(
            Object.entries(entries).map(([key, [marker]]) => [key, { toString: () => marker }]),
        ),
        c: Object.fromEntries(
            Object.entries(entries).map(([id, [, exports]]) => [id, { id, exports }]),
        ),
    }) satisfies DesktopModules;
    const controller = new AbortController();
    const board = new AbortController();
    let available: Dictate | undefined;
    await bindDictation(
        loader,
        version,
        () => {
            if (state.ambiguous) throw new Error("ambiguous renderer");
            return state.bound;
        },
        {
            accountScope: scopeOverride ?? (await sha256Hex(accountKey(signedIn))),
            signal: board.signal,
            update(value) {
                available = value;
            },
        },
    );
    const open = () => available;
    const input = {
        signal: controller.signal,
        recording(finish: () => void) {
            stop = finish;
            calls.push("ready");
        },
        stopping() {
            calls.push("waiting");
        },
        preview(text: string) {
            calls.push(text);
        },
    };
    function change(key: string, value: unknown) {
        values.set(key, value);
        for (const check of watchers) check();
    }
    return {
        calls,
        board,
        watchers,
        controller,
        binding,
        loader,
        state,
        open,
        begin() {
            const listen = open();
            assert.ok(listen);
            return listen(input);
        },
        input,
        change,
        stop: () => stop(),
        requestStop: () => requestStop(),
        preview: () => preview("等"),
    };
}

test("sticky voice binds only a capable signed-in window and checks it again before capture", async () => {
    for (const key of ["account", "user", "voice"]) {
        const f = await fixture();
        const listen = f.open();
        assert.ok(listen);
        f.change(key, undefined);
        assert.equal(f.open(), undefined);
        await assert.rejects(listen(f.input));
        assert.deepEqual(f.calls, []);
    }
});

test("sticky voice respects microphone ownership and only finishes once", async () => {
    const f = await fixture();
    const listen = f.open();
    assert.ok(listen);
    f.state.free = false;
    await assert.rejects(listen(f.input), { name: "NotReadableError" });
    assert.deepEqual(f.calls, ["claim", "dispose"]);
    f.state.free = true;
    f.calls.length = 0;
    const result = listen(f.input);
    await new Promise<void>((resolve) => setImmediate(resolve));
    f.preview();
    f.stop();
    f.stop();
    assert.equal(await result, "等周五");
    f.preview();
    assert.deepEqual(f.calls, ["claim", "start", "ready", "等", "waiting", "finish", "dispose"]);
    f.board.abort();
    assert.equal(f.watchers.size, 0);
});

test("sticky voice releases capture on cancellation, account change and window retirement", async () => {
    for (const cause of ["cancel", "account", "window", "permission"]) {
        const f = await fixture();
        const listen = f.open();
        assert.ok(listen);
        const result = listen(f.input);
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (cause === "cancel") f.controller.abort();
        if (cause === "account") f.change("account", "other");
        if (cause === "window") f.binding.abortController.abort();
        if (cause === "permission") f.change("voice", { isCapable: false });
        await assert.rejects(result);
        f.preview();
        f.stop();
        assert.deepEqual(f.calls, ["claim", "start", "ready", "dispose"]);
        f.board.abort();
        assert.equal(f.watchers.size, 0);
    }
});

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

test("the recorder is ready only after a live first frame, and failures release it", async () => {
    for (const cause of ["denied", "cancelled", "flushed"]) {
        const f = await fixture();
        let fail!: () => void;
        f.state.firstFrame = new Promise<void>((_, reject) => {
            fail = () => reject(new Error("no frames"));
        });
        const result = f.begin();
        await turn();
        assert.deepEqual(f.calls, ["claim", "start"]);
        if (cause === "flushed") {
            f.requestStop();
            assert.equal(await result, "等周五");
            assert.deepEqual(f.calls, ["claim", "start", "waiting", "flush", "dispose"]);
            fail();
        } else {
            if (cause === "cancelled") f.controller.abort();
            fail();
            await assert.rejects(result);
            assert.deepEqual(f.calls, ["claim", "start", "dispose"]);
        }
        f.board.abort();
        assert.equal(f.watchers.size, 0);
    }
});

test("cancel and lost window evidence invalidate preview and queued finish immediately", async () => {
    for (const cause of ["ambiguous", "cancel", "window"]) {
        const f = await fixture();
        const result = f.begin();
        await turn();
        if (cause === "ambiguous") f.state.ambiguous = true;
        if (cause === "cancel") f.controller.abort();
        if (cause === "window") f.state.bound = false;
        f.preview();
        f.stop();
        await assert.rejects(result);
        assert.deepEqual(f.calls, ["claim", "start", "ready", "dispose"]);
        f.board.abort();
        assert.equal(f.watchers.size, 0);
    }
});

test("two sticky editors cannot record concurrently even before the native claim settles", async () => {
    const a = await fixture();
    const b = await fixture();
    const first = a.begin();
    const second = assert.rejects(b.begin(), { name: "NotReadableError" });
    await turn();
    assert.deepEqual(b.calls, []);
    await second;
    a.controller.abort();
    await assert.rejects(first);
});

test("only reviewed dictation profiles with intact cached modules expose capture", async () => {
    const f = await fixture();
    for (const version of ["26.1212.42035", "26.1218.51550", "unknown"]) {
        assert.equal((await fixture(version)).open(), undefined);
    }
    const listen = f.open();
    assert.ok(listen);
    Reflect.deleteProperty(f.loader.c, "k7mz");
    f.change("auth", signedIn);
    assert.equal(f.open(), undefined);
    await assert.rejects(listen(f.input));
    assert.deepEqual(f.calls, []);
});

test("native sign-in and selected workspace must agree until the result arrives", async () => {
    for (const delta of [
        { authLoading: true },
        { accountLoading: true },
        { userId: "changed" },
        { accountId: "changing" },
        { authenticatedAccountId: null },
        { authMethod: "apikey" },
        { hasChatGptToken: false },
    ]) {
        const f = await fixture();
        const result = f.begin();
        await turn();
        f.change("auth", { ...signedIn, ...delta });
        assert.equal(f.open(), undefined);
        await assert.rejects(result);
        assert.deepEqual(f.calls, ["claim", "start", "ready", "dispose"]);
    }
});

test("an account grant cannot outlive the visible board or be reused on reauthorization", async () => {
    const foreign = await fixture(build, "another-board");
    assert.equal(foreign.open(), undefined);
    foreign.board.abort();
    const f = await fixture();
    const initial = f.open();
    assert.ok(initial);
    f.change("voice", { isCapable: false });
    assert.equal(f.open(), undefined);
    f.change("voice", { isCapable: true });
    await assert.rejects(initial(f.input));
    assert.deepEqual(f.calls, []);
    f.board.abort();
    await turn();
    assert.equal(f.open(), undefined);
    assert.equal(f.watchers.size, 0);
});
