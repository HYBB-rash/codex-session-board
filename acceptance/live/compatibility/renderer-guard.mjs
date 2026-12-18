import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const load = createRequire(resolve("package.json"));
const { nativeModeControl, usesWindowRpc } = load("./dist/runtime/sidebar-tasks.js");

function fixture(renderer) {
    assert.match(renderer, /^webview\/assets\/[\w.-]+\.js$/);
    const origin = "https://fixture.invalid";
    const script = { src: origin + renderer.slice("webview".length) };
    const control = {
        id: "mode",
        isConnected: true,
        closest: () => null,
        ariaExpanded: "false",
        textContent: "Codex",
        ariaLabel: "Current: Codex",
        checkVisibility: () => true,
    };
    let menuQueried = false;
    globalThis.location = { origin };
    globalThis.window = { __officialPlatform: "linux" };
    globalThis.window.top = globalThis.window;
    globalThis.document = {
        querySelectorAll(query) {
            if (query.startsWith("script")) return [script];
            assert(query.includes("button"));
            menuQueried = true;
            return [control];
        },
    };
    const windowRpc = usesWindowRpc();
    const menuFound = nativeModeControl() === control;
    return { renderer, windowRpc, menuQueried, menuFound };
}

const [reference, candidate] = process.argv.slice(2);
console.log(JSON.stringify({ reference: fixture(reference), candidate: fixture(candidate) }));
