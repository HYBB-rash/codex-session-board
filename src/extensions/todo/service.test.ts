import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import {
    type DesktopConnection,
    localHostId,
    type SidebarContext,
    type Thread,
} from "../desktop/connection.js";
import { createTodoService } from "./service.js";
import type { TodoInput } from "./types.js";

const scope = "a".repeat(64);
const owner: SidebarContext = { accountId: "test", userId: "test", sections: [] };
const cwd = "/tmp/todo-fixture";
const hostId = localHostId;
const destination = { hostId, projectId: "project", roots: [cwd] };
const thread = {
    id: "aabbccdd-0000-4000-9000-000000000000",
    cwd,
    projectId: destination.projectId,
} as Thread;
const input: TodoInput = {
    hostId,
    cwd,
    text: "Queued task",
    persisted: "Queued task",
    document: { type: "doc" },
    attachments: [],
    settings: {
        model: null,
        effort: null,
        mode: "default",
        permission: { mode: "auto" },
        worktree: null,
    },
};

function fixture(options?: { rejectFirstSend?: boolean; failFirstPlacement?: boolean }) {
    const files = new Map<string, string>();
    const attempts: string[] = [];
    let accepted = false;
    let placements = 0;
    let provisions = 0;
    const runDirectories: string[] = [];
    let liveThread = thread;

    const desktop = {
        async navigate(command: { kind: string; worktreesRoot: string }) {
            if (command.kind !== "todo-worktree") return true;
            provisions++;
            const workspace = `${command.worktreesRoot}/checkout`;
            return { worktreeGitRoot: workspace, worktreeWorkspaceRoot: workspace };
        },
        capture: () => ({ hostId, epoch: 0 }),
        assertCurrent() {},
        dataHome: async () => "/codex",
        async taskCommand(
            _connection: unknown,
            directory: string,
            [command, source, destination]: string[],
        ) {
            if (command === "/bin/pwd") return { exitCode: 0, stdout: directory };
            if (command === "/bin/sh" && destination?.includes("git rev-parse"))
                return { exitCode: 0, stdout: `${cwd}/.git\n${"a".repeat(40)}\nHEAD\n` };
            if (command !== "/bin/ln") return { exitCode: 0 };
            if (!source || !destination || files.has(destination)) return { exitCode: 1 };
            files.set(destination, files.get(source) ?? "");
            return { exitCode: 0 };
        },
        taskFiles: {
            async list(_connection: unknown, directory: string) {
                return [...files.keys()]
                    .filter((file) => file.startsWith(`${directory}/`))
                    .map((file) => ({ fileName: file.slice(directory.length + 1), isFile: true }));
            },
            async read(_connection: unknown, file: string) {
                const data = files.get(file);
                if (data === undefined) throw new Error("missing");
                return data;
            },
            async write(_connection: unknown, path: string, data: string) {
                files.set(path, data);
            },
            async remove(_connection: unknown, path: string) {
                files.delete(path);
            },
        },
        async request(
            _connection: unknown,
            method: string,
            params: { clientUserMessageId: string; cwd: string },
        ) {
            if (method === "thread/start") {
                runDirectories.push(params.cwd);
                liveThread = { ...thread, cwd: params.cwd };
                return { thread: liveThread, model: "model" };
            }
            assert.equal(method, "turn/start");
            if (options?.rejectFirstSend && !attempts.length) {
                attempts.push(params.clientUserMessageId);
                throw Object.assign(new Error("transport unavailable"), {
                    name: "NativeRequestUnsent",
                });
            }
            attempts.push(params.clientUserMessageId);
            if (options?.rejectFirstSend) return { turn: { id: "first-accepted-turn" } };
            throw new Error("receipt lost");
        },
        async turns() {
            return {
                nextCursor: null,
                data: accepted
                    ? [
                          {
                              id: "original-turn",
                              items: [{ type: "userMessage", clientId: attempts[0] }],
                          },
                      ]
                    : [],
            };
        },
    } as unknown as DesktopConnection;

    function window() {
        const service = createTodoService(desktop, {
            scope: () => scope,
            fresh: async () => owner,
            target: () => destination,
            verify: async () => destination,
            async place() {
                placements++;
                if (options?.failFirstPlacement && placements === 1)
                    throw new Error("native placement unavailable");
                return liveThread;
            },
            published() {},
            changed() {},
            proof() {},
        });
        service.activate(scope, []);
        return service;
    }

    return {
        window,
        attempts,
        runDirectories,
        provisions: () => provisions,
        accept: () => {
            accepted = true;
        },
        placements: () => placements,
    };
}

async function until<T>(read: () => T | undefined): Promise<T> {
    for (let tries = 0; tries < 50; tries++) {
        const value = read();
        if (value !== undefined) return value;
        await setTimeout(1);
    }
    throw new Error("TODO state did not settle");
}

test("one window claims a saved revision and an ambiguous receipt recovers the original message", async () => {
    const state = fixture();
    const first = state.window();
    const second = state.window();
    await Promise.all([first.refresh(owner, [hostId]), second.refresh(owner, [hostId])]);
    const draft = await first.open({ ...destination, hostId });
    await draft.save(input, crypto.randomUUID());
    assert.equal(state.attempts.length, 0);
    const request = { id: draft.binding.id, hostId, revision: 1 };

    const claims = await Promise.allSettled([first.run(request), second.run(request)]);
    assert.equal(claims.filter(({ status }) => status === "fulfilled").length, 1);
    const observed = claims[0]?.status === "fulfilled" ? first : second;
    await until(() => observed.cards().find(({ status }) => status === "checking"));
    assert.equal(state.attempts.length, 1);
    await assert.rejects(observed.run(request), /已开始启动/);

    const restarted = state.window();
    await restarted.refresh(owner, [hostId]);
    assert.equal(restarted.cards()[0]?.status, "checking");
    state.accept();
    await restarted.check(request);
    await until(() => Object.values(restarted.handoffs())[0]);
    assert.equal(restarted.cards().length, 0);
    assert.equal(state.placements(), 1);
    assert.equal(state.attempts.length, 1);
});

test("an unsent request can retry and a placement failure only retries placement", async () => {
    const state = fixture({ rejectFirstSend: true, failFirstPlacement: true });
    const first = state.window();
    await first.refresh(owner, [hostId]);
    const draft = await first.open({ ...destination, hostId });
    await draft.save(input, crypto.randomUUID());
    const request = { id: draft.binding.id, hostId, revision: 1 };

    await first.run(request);
    const failed = await until(() => first.cards().find(({ status }) => status === "retry"));
    assert.equal(failed.preview, input.text);
    assert.equal(state.placements(), 0);

    await first.run(request);
    await until(() => first.cards().find(({ status }) => status === "placing"));
    assert.equal(state.attempts.length, 2);
    assert.equal(state.placements(), 1);

    const restarted = state.window();
    await restarted.refresh(owner, [hostId]);
    await until(() => Object.values(restarted.handoffs())[0]);
    assert.equal(restarted.cards().length, 0);
    assert.equal(state.placements(), 2);
    assert.equal(state.attempts.length, 2);
});

test("retry retains the verified native worktree across a service restart", async () => {
    const state = fixture({ rejectFirstSend: true });
    const first = state.window();
    await first.refresh(owner, [hostId]);
    const draft = await first.open({ ...destination, hostId });
    await draft.save(
        {
            ...input,
            settings: {
                ...input.settings,
                worktree: {
                    startingState: { type: "branch", branchName: "main" },
                    environmentConfigPath: null,
                },
            },
        },
        crypto.randomUUID(),
    );
    const request = { id: draft.binding.id, hostId, revision: 1 };
    await first.run(request);
    await until(() => first.cards().find(({ status }) => status === "retry"));

    const restarted = state.window();
    await restarted.refresh(owner, [hostId]);
    await restarted.run(request);
    await until(() => Object.values(restarted.handoffs())[0]);
    assert.equal(state.provisions(), 1);
    assert.equal(state.runDirectories.length, 2);
    assert.match(state.runDirectories[0] ?? "", /^\/codex\/worktrees\/todo-/);
    assert.equal(state.runDirectories[0], state.runDirectories[1]);
});

test("an edit replaces the same draft and prevents stale saves and runs", async () => {
    const state = fixture();
    const writer = state.window();
    const other = state.window();
    await Promise.all([writer.refresh(owner, [hostId]), other.refresh(owner, [hostId])]);
    const draft = await writer.open({ hostId });
    await draft.save(input, crypto.randomUUID());

    const request = { id: draft.binding.id, hostId, revision: 1 };
    const [edit, stale] = await Promise.all([writer.open(request), other.open(request)]);
    const text = "Updated before running";
    await edit.save({ ...input, text, persisted: text }, crypto.randomUUID());
    await assert.rejects(stale.save(input, crypto.randomUUID()), /已在另一端更新/);
    await assert.rejects(other.run(request), /已在另一端更新/);
    assert.equal(state.attempts.length, 0);

    const current = await other.open({ ...request, revision: 2 });
    assert.equal(current.binding.id, draft.binding.id);
    assert.equal(current.binding.input?.text, text);
});
