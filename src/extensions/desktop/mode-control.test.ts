import assert from "node:assert/strict";
import test from "node:test";
import { nativeModeControl } from "../../runtime/sidebar-tasks.js";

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
