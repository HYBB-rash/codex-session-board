import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256Hex } from "../encoding.js";
import { type GenerationAccess, verifyGeneration } from "./generation-access.js";
import { accountKey, localHostId } from "./identity.js";
import type { DesktopModules } from "./native-modules.js";
import { availableModels, generateCleanup } from "./text-generation.js";

function fixture() {
    const life = new AbortController();
    const seen: (string | null)[] = [];
    let disposed = 0;
    const pages: unknown[] = [];
    const client = { hostId: "local" };
    const state = {
        user: "user",
        workspace: "workspace",
        login: {
            authMethod: "chatgpt",
            accountId: "workspace",
            authenticatedAccountId: "workspace",
            userId: "user",
        },
        connection: { hostId: "local", status: "ready", client },
        host: { status: "ready", client },
    };
    const manager = {
        getHostId: async () => "local",
        sendRequest: async () => pages.shift(),
    };
    const binding = {
        abortController: life,
        scope: { get: (key: keyof typeof state) => state[key] },
        getManagerForHost: () => manager,
    };
    const service = {
        generate({ model }: { model: string | null }) {
            seen.push(model);
            return {
                wait: async () => "原意",
                [Symbol.dispose]() {
                    disposed++;
                },
            };
        },
    };
    const modules = Object.assign(() => ({}), {
        m: { GaA7: "setAppServices" },
        c: Object.fromEntries(
            Object.entries({
                l00C: { M: "host", V: "connection" },
                SPnB: {
                    P: "login",
                    chatGptAuthenticatedUserId$: "user",
                    chatGptAuthenticatedAccountId$: "workspace",
                },
                iDH4: { l: () => binding },
                GaA7: { appServices: { textGeneration: service } },
            }).map(([id, exports]) => [id, { id, exports }]),
        ),
    }) as DesktopModules;
    const access = async () =>
        verifyGeneration(
            modules,
            await sha256Hex(accountKey(state.login)),
            life.signal,
            localHostId,
            () => true,
        );
    return { access, life, pages, state, seen, disposed: () => disposed };
}

const model = { model: "provider/fast", displayName: "Fast", isDefault: true };
const generate = (access: GenerationAccess, id: string | null) =>
    generateCleanup(access, id, "清理", "原文");

test("模型列表按原生标识分页去重，跟随默认留空，过期模型不发请求", async () => {
    const f = fixture(),
        access = await f.access();
    f.pages.push(
        { data: [model, { model: "secret", hidden: true }], nextCursor: "more" },
        { data: [model, { model: "other" }] },
    );
    assert.deepEqual(await availableModels(access), [
        { id: model.model, name: "Fast" },
        { id: "other", name: "other" },
    ]);
    assert.equal(await generate(access, null), "原意");
    f.pages.push({ data: [model] }, { data: [] });
    assert.equal(await generate(access, model.model), "原意");
    assert.equal(await generate(access, model.model), null);
    assert.deepEqual(f.seen, [null, model.model]);
    assert.equal(f.disposed(), 2);
});

test("账号、连接、分页和取消均不接受迟到内容", async () => {
    const f = fixture(),
        access = await f.access();
    f.pages.push({ data: [], nextCursor: "x" }, { data: [], nextCursor: "x" });
    await assert.rejects(availableModels(access), { assistanceIssue: "modelCursor" });
    f.state.workspace = "other";
    await assert.rejects(generate(access, null), { assistanceIssue: "connectionChanged" });
    f.state.workspace = "workspace";
    const pending = generate(access, null);
    f.life.abort();
    await assert.rejects(pending);
    assert.equal(f.disposed(), 1);
    const other = fixture(),
        replaced = await other.access();
    other.state.connection.client = { hostId: "local" };
    await assert.rejects(generate(replaced, null), { assistanceIssue: "connectionChanged" });
});
