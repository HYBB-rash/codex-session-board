import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, setLocale } from "../../i18n/core.js";
import { shell } from "../../i18n/shell.js";
import type { ConversationOpenResult } from "../../navigation/contract.js";
import { bindBoardNavigation } from "./navigation.js";

test("navigation reads the current language at failure without retrying a route", async (context) => {
    const initial = getLocale();
    context.after(() => setLocale(initial));
    let attempts = 0;
    let result: ConversationOpenResult = "unavailable";
    const layout = {
        async openConversation() {
            attempts++;
            return result;
        },
        closeConversation() {},
    };
    const routes = bindBoardNavigation(layout, {
        unavailableMessage: () => shell("noSessionArea"),
        request: async () => assert.fail("unexpected request"),
        open: async () => assert.fail("unexpected navigation"),
        findTrigger: () => null,
    });
    setLocale("zh-CN");
    const session = routes.conversation.open("fixture");
    setLocale("en-US");
    await assert.rejects(session, { message: "This Codex window has no session area." });
    const draft = routes.showDraft({ watch: () => assert.fail("unexpected watch") });
    setLocale("zh-CN");
    await assert.rejects(draft, { message: "当前 Codex 窗口未提供会话区域。" });
    result = "target-changed";
    assert.equal(await routes.conversation.open("fixture"), false);
    result = "opened";
    assert.equal(await routes.conversation.open("fixture"), true);
    assert.equal(attempts, 4);
});
