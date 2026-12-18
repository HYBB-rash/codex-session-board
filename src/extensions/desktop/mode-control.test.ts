import assert from "node:assert/strict";
import test from "node:test";
import { nativeModeControl } from "../../runtime/sidebar-tasks.js";

test("presentation changes cannot reassign the native trigger to a different menu", (t) => {
    const location = { origin: "https://fixture.invalid" };
    const window = { __officialPlatform: "linux" };
    const control = {
        ariaExpanded: "false",
        hasAttribute: () => false,
        ariaLabel: "Current: ChatGPT Work",
        querySelector: (selector: string) =>
            selector === ".sr-only" ? { textContent: "ChatGPT Work" } : undefined,
        checkVisibility: () => true,
    };
    const decoy = { ...control, ariaLabel: "Sidebar settings" };
    const nodes = [control, decoy];
    const document = {
        querySelectorAll(query: string) {
            if (query.startsWith("script"))
                return [{ src: `${location.origin}/assets/348410.db75a7f5a0.js` }];
            assert(query.includes("nav") && query.includes("menu"));
            return query.includes("data-optically-align") ? [] : nodes;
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
    assert.equal(nativeModeControl(), control);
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
