import assert from "node:assert/strict";
import { test } from "node:test";
import type { DesktopModules } from "./native-modules.js";
import { bindDictation } from "./sticky-dictation.js";

function fixture() {
    const values = new Map<string, unknown>([
        ["user", "u"],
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
    const state = { free: true, bound: true };
    function Recorder() {
        return {
            async takeOver(ifFree: boolean) {
                assert.equal(ifFree, true);
                calls.push("claim");
                return state.free;
            },
            prepareStreaming(surface: string, context: unknown, update: typeof preview) {
                assert.equal(surface, "composer");
                assert.equal(context, undefined);
                preview = update;
            },
            async start() {
                calls.push("start");
                return { getTracks: () => [] };
            },
            async finish() {
                calls.push("finish");
                return "等周五";
            },
            dispose() {
                calls.push("dispose");
            },
        };
    }
    const entries = {
        k7mz: ["acquireBeforeActivation", { X: Recorder }],
        iDH4: ["getManagerForHost", { l: () => binding }],
        ChYf: ["dictation.composer", { G: "voice" }],
        GaA7: ["setAppServices", { appServices: { dictationStreaming: {}, realtimeVoice: {} } }],
        SPnB: [
            "chatGptAuthenticatedAccountId$",
            { chatGptAuthenticatedUserId$: "user", chatGptAuthenticatedAccountId$: "account" },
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
    const open = () => bindDictation(loader, () => state.bound);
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
        watchers,
        controller,
        binding,
        state,
        open,
        input,
        change,
        stop: () => stop(),
        preview: () => preview("等"),
    };
}

test("sticky voice binds only a capable signed-in window and checks it again before capture", async () => {
    for (const key of ["account", "user", "voice"]) {
        const f = fixture();
        const listen = f.open();
        assert.ok(listen);
        f.change(key, undefined);
        assert.equal(f.open(), undefined);
        await assert.rejects(listen(f.input));
        assert.deepEqual(f.calls, []);
    }
});

test("sticky voice respects microphone ownership and only finishes once", async () => {
    const f = fixture();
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
    assert.equal(f.watchers.size, 0);
});

test("sticky voice releases capture on cancellation, account change and window retirement", async () => {
    for (const cause of ["cancel", "account", "window", "permission"]) {
        const f = fixture();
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
        assert.equal(f.watchers.size, 0);
    }
});
