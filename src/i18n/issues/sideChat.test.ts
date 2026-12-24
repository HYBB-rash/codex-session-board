import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, setLocale } from "../core.js";
import { sideChatIssue } from "../wire/sideChat.js";
import { sideChatDiagnostics } from "./sideChat.js";

test("side chat diagnostics localize only fixed wire reasons", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const byWire = new Map(sideChatDiagnostics);
    const originals = Object.values(sideChatIssue);
    assert.equal(byWire.size, originals.length);
    for (const original of originals) {
        const render = byWire.get(original);
        assert.ok(render);
        setLocale("en-US");
        assert.doesNotMatch(render(), /\p{Script=Han}/u);
        setLocale("zh-CN");
        assert.equal(render(), original);
    }
    assert.deepEqual(Object.values(sideChatIssue), originals);
    assert.equal(byWire.get("Codex 外部错误"), undefined);
});
