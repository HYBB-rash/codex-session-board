import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudDraftModel } from "./cloud-draft-model.js";
import type { DesktopScope } from "./world.js";

function fixture(status: string = "allowed") {
    const access = { value: { status } };
    const modules = Object.assign(() => assert.fail("must use loaded modules"), {
        c: {
            Q8aV: { exports: { startNewConversation: () => undefined } },
            OFP1: { exports: { l: access } },
        },
        m: {
            Q8aV: "preferWorkMode codexAppMode onFreshChatDraftCreated",
            OFP1: "Unrestricted work_mode l:()=>",
        },
    });
    const scope: DesktopScope = { get: (atom) => atom.value, set: () => undefined };
    return { modules, scope, access };
}

test("Work drafts use the Work-mode preference", async () => {
    const { modules, scope } = fixture();
    assert.deepEqual(await cloudDraftModel(modules, scope, "work", new AbortController().signal), {
        preferWorkMode: true,
    });
});

test("Work drafts do not silently proceed when access is unavailable", async () => {
    const { modules, scope } = fixture("blocked");
    assert.deepEqual(
        await cloudDraftModel(modules, scope, "work", new AbortController().signal),
        {},
    );
});
