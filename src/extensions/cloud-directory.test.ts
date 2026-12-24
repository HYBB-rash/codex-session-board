import assert from "node:assert/strict";
import test from "node:test";
import { cloudIssue } from "../i18n/wire/cloud.js";
import { cloudConversation } from "./cloud-directory.js";

for (const exact of [false, true]) {
    test(`${exact ? "detail" : "summary"} parsing never fills in missing Work origin`, () => {
        const raw = { [exact ? "conversation_id" : "id"]: crypto.randomUUID(), is_archived: false };
        assert.throws(() => cloudConversation(raw, exact), { message: cloudIssue.originMissing });
        for (const origin of [undefined, null, "", "other", "TPP", false]) {
            assert.throws(() => cloudConversation({ ...raw, conversation_origin: origin }, exact), {
                message: cloudIssue.originMissing,
            });
        }
        assert.equal(
            cloudConversation({ ...raw, conversation_origin: "tpp" }, exact).origin,
            "tpp",
        );
    });
}
