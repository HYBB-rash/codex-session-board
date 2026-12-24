import assert from "node:assert/strict";
import test from "node:test";
import { nativeModeControl } from "../../runtime/sidebar-tasks.js";
import { nativeStopLabel } from "./native-copy.js";

test("presentation changes cannot reassign the native trigger to a different menu", (t) => {
    const location = { origin: "https://fixture.invalid" };
    const window = { __officialPlatform: "linux" };
    const control = {
        ariaExpanded: "false",
        id: "trigger",
        isConnected: true,
        closest: () => null,
        disabled: false,
        ariaDisabled: "false",
        textContent: "ChatGPT Work",
        ariaLabel: "Current: ChatGPT Work",
        getAttribute: () => null,
        checkVisibility: () => true,
    };
    const decoy = { ...control, ariaLabel: "Sidebar settings" };
    const nodes = [decoy];
    const document = {
        querySelectorAll(query: string) {
            if (query.startsWith("script"))
                return [{ src: `${location.origin}/assets/348410.db75a7f5a0.js` }];
            assert(query.includes("nav") && query.includes("menu"));
            return query.includes("data-optically-align") ? [decoy] : nodes;
        },
    };
    for (const [name, value] of Object.entries({ location, window, document })) {
        const prior = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { value, configurable: true });
        t.after(() => {
            if (prior) Object.defineProperty(globalThis, name, prior);
            else Reflect.deleteProperty(globalThis, name);
        });
    }
    assert.equal(
        nativeModeControl(),
        undefined,
        "a settings button with the old styling is not a mode",
    );
    nodes.push(control);
    assert.equal(nativeModeControl(), control);
    for (const changes of [
        { disabled: true },
        { ariaDisabled: "true" },
        { isConnected: false },
        { checkVisibility: () => false },
        { textContent: "Calendar", ariaLabel: "Current: Calendar" },
    ]) {
        nodes[1] = { ...control, ...changes };
        assert.equal(nativeModeControl(), undefined);
        assert.equal(nativeModeControl(true), undefined);
    }
    nodes[1] = { ...control, textContent: "Codex", ariaLabel: "切换模式，当前：Codex" };
    assert.equal(nativeModeControl(), nodes[1]);
    nodes[1] = {
        ...control,
        textContent: "ChatGPTChatGPT",
        ariaLabel: "切换模式，当前模式：ChatGPT",
    };
    assert.equal(nativeModeControl(), nodes[1]);
    for (const ariaLabel of ["ChatGPT settings", "Current: Codex", "Current: ChatGPT / Codex"]) {
        nodes[1] = { ...control, textContent: "ChatGPTChatGPT", ariaLabel };
        assert.equal(nativeModeControl(), undefined);
    }
    for (const [title, ariaLabel] of [
        ["ChatGPT Work", "Switch mode, current mode: ChatGPT Work"],
        ["ChatGPT 工作", "切换模式，当前模式：ChatGPT 工作"],
        ["Codex", "Switch mode, current mode: Codex"],
        ["Codex", "切换模式，当前模式：Codex"],
    ] as const) {
        nodes[1] = { ...control, textContent: title, ariaLabel };
        assert.equal(nativeModeControl(), nodes[1]);
    }
    for (const [title, ariaLabel] of [
        ["Codex", "Current mode: Codex / Codex"],
        ["ChatGPT Work", "Current mode: ChatGPT / ChatGPT Work"],
        ["ChatGPT 工作", "切换模式，当前模式：ChatGPT 工作 / ChatGPT"],
        ["ChatGPT", "Current mode: ChatGPT 未知"],
        ["Codex", "Dark mode: Codex"],
        ["Codex", "切换模式，当前模式：未知"],
        ["Codex", "Changer de mode, mode actuel : Codex"],
    ] as const) {
        nodes[1] = { ...control, textContent: title, ariaLabel };
        assert.equal(nativeModeControl(), undefined, ariaLabel);
    }
    nodes[1] = control;
    nodes.push({ ...control });
    assert.equal(nativeModeControl(), undefined);
    nodes.pop();
    control.ariaExpanded = "mixed";
    assert.equal(nativeModeControl(), undefined);
    control.ariaExpanded = "true";
    control.ariaLabel = "Current: Enhancer";
    assert.equal(nativeModeControl(), undefined);
    control.ariaLabel = "Current: ChatGPT Work";
    window.__officialPlatform = "darwin";
    assert.equal(nativeModeControl(), undefined);
});

test("Work accepts its own stop labels independently from the sidebar mode", () => {
    for (const label of ["Stop", "Stop generating", "停止", "停止生成", "停止回答"])
        assert.equal(nativeStopLabel("work", label), true);
    for (const label of [null, "停止录音", "Stop recording", "Interrupt", "中断", "Send"])
        assert.equal(nativeStopLabel("work", label), false);
});
