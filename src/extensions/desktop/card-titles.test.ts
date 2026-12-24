import assert from "node:assert/strict";
import { test } from "node:test";
import { getLocale, readText, setLocale } from "../../i18n/core.js";
import { diagnosticText } from "../../i18n/diagnostics.js";
import {
    codexContext,
    recentMessages,
    saveCardTitle,
    suggestCardTitle,
    type TitleTarget,
} from "./card-titles.js";
import type { GenerationAccess } from "./generation-access.js";
import { localHostId } from "./identity.js";

function fixture() {
    const state = {
        writes: 0,
        prompts: [] as string[],
        reads: 0,
        title: "原标题",
        revoked: false,
        skipped: false,
        ignored: false,
    };
    const card = {
        threadId: "sample",
        title: "原标题",
        hostId: localHostId,
    } as TitleTarget["card"];
    const target: TitleTarget = {
        card,
        check: () => card,
        refresh: () => {},
        client: "current",
        async recent() {
            return ["更正后的主题", ...Array<string>(5).fill("讨论"), "第一个主题"].map(
                (text, index) => ({
                    id: String(index),
                    status: "completed",
                    items: [
                        { id: "u", type: "userMessage", content: [{ type: "text", text }] },
                        { id: "a", type: "agentMessage", text: "建议", phase: "final_answer" },
                    ],
                }),
            );
        },
    };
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
                    state.prompts.push(String(prompt));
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
                    turns: [{ userMessage: "第一个主题" }],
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
    const { state, access, save, target } = fixture();
    const context = await codexContext(access, target);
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
    await assert.rejects(save(), { assistanceIssue: "renameMismatch" });
    assert.equal(state.writes, 1);
});

test("未加载会话也走近期摘要，仅包含用户输入和完成的回复，排除工具、评论和附件", async () => {
    const { access, target } = fixture();
    access.manager.getRecentTurnMessageContext = async () => null;
    assert.equal((await codexContext(access, target)).messages.length, 12);
    const answer = { type: "agentMessage", text: "最终回复", id: "a" };
    const user = {
        type: "userMessage",
        id: "u",
        content: [
            { type: "text", text: "提问" },
            { type: "localImage", text: "路径" },
        ],
    };
    const recent = recentMessages([
        { id: "c", status: "inProgress", items: [user, answer] },
        { id: "b", status: "completed", items: [user, { ...answer, phase: "commentary" }] },
        {
            id: "a",
            status: "completed",
            items: [user, { type: "toolOutput", id: "tool", text: "命令输出" }, answer],
        },
    ]);
    assert.deepEqual(
        recent.map((message) => message.text),
        ["提问", "最终回复", "提问", "提问"],
    );
});

test("长内容保留末尾的真实请求并限定总长度", () => {
    const text = `请看这段日志。${"旧信息".repeat(1500)}现在只调研导出性能，不要改代码。`;
    const [user] = recentMessages([
        {
            id: "log",
            status: "completed",
            items: [{ id: "prompt", type: "userMessage", content: [{ type: "text", text }] }],
        },
    ]);
    assert.match(user?.text ?? "", /^请看这段日志。.*现在只调研导出性能，不要改代码。$/su);
    assert.ok((user?.text.length ?? 0) <= 1000);
});

test("language affects title errors without changing the prompt, source text or request count", async (t) => {
    const locale = getLocale();
    t.after(() => setLocale(locale));
    const { state, access, save, target } = fixture();
    const context = await codexContext(access, target);
    for (const language of ["zh-CN", "en-US"] as const) {
        setLocale(language);
        assert.equal(await suggestCardTitle(access, state.title, context), "📦｜整理交付物");
    }
    assert.equal(state.prompts.length, 2);
    assert.equal(state.prompts[0], state.prompts[1]);
    state.title = "手动输入";
    const issue = await save().catch((error: unknown) => error);
    assert.ok(issue instanceof Error);
    const text = diagnosticText(issue);
    assert.equal(readText(text), "The original title changed. Check the current title.");
    setLocale("zh-CN");
    assert.equal(readText(text), "原标题已变化，请重新核对。");
    assert.equal(state.reads, 1);
    assert.equal(state.writes, 0);
    assert.equal(state.title, "手动输入");
});
