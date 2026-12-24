import assert from "node:assert/strict";
import { test } from "node:test";
import { codexContext, saveCardTitle, suggestCardTitle, type TitleTarget } from "./card-titles.js";
import type { GenerationAccess } from "./generation-access.js";
import { localHostId } from "./identity.js";

function fixture() {
    const state = {
        writes: 0,
        reads: 0,
        title: "原标题",
        revoked: false,
        skipped: false,
        ignored: false,
    };
    const card = { threadId: "sample", title: "原标题", hostId: localHostId };
    const target = { check: () => card, refresh: () => {}, client: "current" } as TitleTarget;
    const life = new AbortController();
    const access: GenerationAccess = {
        signal: life.signal,
        host: localHostId,
        clientId: target.client,
        check() {
            if (state.revoked) throw Error("换代");
        },
        services: {
            threadMetadataGeneration: {
                async generateTitle({ prompt, modelProvider, readOnlyAppToolAllowlist }) {
                    assert.equal(modelProvider, "provider");
                    assert.deepEqual(readOnlyAppToolAllowlist, []);
                    assert.match(String(prompt), /更正后的主题/);
                    assert.doesNotMatch(String(prompt), /第一个主题/);
                    return { title: "📦｜整理交付物" };
                },
            },
        },
        manager: {
            getHostId: async () => "local",
            async getRecentTurnMessageContext() {
                return {
                    modelProvider: "provider",
                    turns: [
                        { userMessage: "第一个主题" },
                        ...Array(5).fill({ userMessage: "讨论", assistantMessage: "建议" }),
                        { userMessage: "更正后的主题" },
                    ],
                };
            },
            async sendRequest(method) {
                assert.equal(method, "thread/read");
                state.reads++;
                return { thread: { id: card.threadId, name: state.title } };
            },
            async setThreadTitleWithResult(id, title, options) {
                assert.equal(id, card.threadId);
                assert.deepEqual(options, {
                    source: "manual",
                    expectedServerTitles: ["原标题"],
                    requireAcknowledgement: true,
                });
                if (state.skipped) return "skipped";
                state.writes++;
                if (!state.ignored) state.title = title;
                return "applied";
            },
        },
    };
    return {
        state,
        access,
        target,
        save: () => saveCardTitle(access, target, card.title, "调整后的标题"),
    };
}

test("最近对话生成只读建议，可单独确认手动修改的标题并读回", async () => {
    const { state, access, save } = fixture();
    const context = await codexContext(access, "sample");
    assert.equal(await suggestCardTitle(access, state.title, context), "📦｜整理交付物");
    assert.equal(state.writes, 0);
    await save();
    assert.equal(state.writes, 1);
    assert.equal(state.title, "调整后的标题");
    assert.equal(state.reads, 2);
});

test("原名冲突、主机换代或未持久化时不假报成功", async () => {
    for (const failure of [{ title: "新名" }, { skipped: true }, { revoked: true }]) {
        const { state, save } = fixture();
        Object.assign(state, failure);
        await assert.rejects(save());
        assert.equal(state.writes, 0);
    }
    const { state, save } = fixture();
    state.ignored = true;
    await assert.rejects(save(), /不符/);
    assert.equal(state.writes, 1);
});
