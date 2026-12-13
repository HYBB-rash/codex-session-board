import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import {
    type DesktopConnection,
    encodeCardId,
    type HostConnection,
    type HostId,
    localHostId,
    hostId as parseHostId,
    type SidebarContext,
    type Thread,
} from "../desktop/connection.js";
import type { Priority, PriorityEdit } from "../priority-types.js";
import { createPriorities } from "../session-authority/priority.js";
import { createTodoService } from "./service.js";
import { newRunOperation, type TodoInput, type TodoRecord } from "./types.js";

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

const skillName = "fixture";
const skillFile = ".agents/skills/fixture/SKILL.md";
const worktree: TodoInput["settings"]["worktree"] = {
    startingState: { type: "branch", branchName: "main" },
    environmentConfigPath: null,
};
const references = [
    { label: "侧栏实现 (line 17)", path: `${cwd}/existing.ts:17` },
    { label: "旧文件 (line 98)", path: `${cwd}/missing.ts:98` },
    { label: "待生成报告 (line 5)", path: "reports/result.md:5" },
];
const referenceText = [
    ...references.map(({ label, path }) => `[${label}](${path})`),
    "Check [the old report](notes/old.md:10) and `reports/draft.md`.",
].join("\n");
const referenceDraft: TodoInput = {
    ...input,
    text: referenceText,
    persisted: referenceText,
    document: {
        type: "doc",
        content: [
            {
                type: "paragraph",
                content: [
                    ...references.map(({ label, path }) => ({
                        type: "atMention",
                        attrs: { label, path, fsPath: path },
                    })),
                    { type: "atMention", attrs: { label: "unresolved" } },
                ],
            },
        ],
    },
};
const attachedDraft: TodoInput = {
    ...referenceDraft,
    attachments: [
        { kind: "file", name: "brief.md", dataBase64: btoa("Fixture document") },
        { kind: "image", name: "reference.png", mime: "image/png", dataBase64: btoa("fixture") },
    ],
};

interface FixtureOptions {
    host?: HostId;
    defaultWorkspace?: boolean;
    symlinkRoot?: string;
    fresh?(expected?: SidebarContext): Promise<SidebarContext>;
    acknowledge?: boolean;
    incompleteReceipt?: boolean;
    rejectFirstSend?: boolean;
    threadSpeed?: string;
    failFirstPlacement?: boolean;
    skillEnabled?: boolean;
}

const hostOptions: Record<string, unknown> = {
    "config/read": { config: { model: "model" } },
    "configRequirements/read": { requirements: null },
    "model/list": {
        data: [{ model: "model", serviceTiers: [{ id: "priority", name: "Fast" }] }],
        nextCursor: null,
    },
};

function fixture(options?: FixtureOptions) {
    const target = {
        ...destination,
        hostId: options?.host ?? hostId,
        ...(options?.defaultWorkspace && { projectId: null, roots: [] }),
        ...(options?.symlinkRoot && { roots: [options.symlinkRoot] }),
    };
    const files = new Map<string, string>();
    const attempts: string[] = [];
    const binaryReads: string[] = [];
    const requests: { method: string; params: unknown }[] = [];
    let accepted = false;
    let placements = 0;
    let provisions = 0;
    const runDirectories: string[] = [];
    let liveThread = thread;

    function readFile(path: string) {
        const data = files.get(path);
        if (data === undefined) throw new Error(`missing: ${path}`);
        return data;
    }

    function publishFile(source?: string, destination?: string) {
        if (!source || !destination || files.has(destination)) return { exitCode: 1 };
        files.set(destination, files.get(source) ?? "");
        return { exitCode: 0 };
    }

    const skillBytes = btoa("# Fixture skill");
    if (options?.skillEnabled !== undefined) files.set(`${cwd}/${skillFile}`, skillBytes);

    const desktop = {
        async navigate(command: { kind: string; worktreesRoot: string }) {
            if (command.kind !== "todo-worktree") return true;
            assert.match(command.worktreesRoot, /^\/codex\/worktrees\/todo-[\da-f-]+$/);
            provisions++;
            const workspace = `${command.worktreesRoot}/checkout`;
            if (options?.skillEnabled !== undefined)
                files.set(`${workspace}/${skillFile}`, skillBytes);
            return { worktreeGitRoot: workspace, worktreeWorkspaceRoot: workspace };
        },
        capture(host: HostId) {
            assert.equal(host, target.hostId);
            return { hostId: host, epoch: "initial" };
        },
        assertCurrent() {},
        dataHome: async () => "/codex",
        async taskCommand(
            _connection: unknown,
            directory: string,
            [command, source, destination, invocation, identity, draft, name]: string[],
        ) {
            if (command === "/bin/pwd") return { exitCode: 0, stdout: directory };
            if (command === "/bin/sh" && destination === "cd && /bin/pwd -P")
                return { exitCode: 0, stdout: `${cwd}\n` };
            if (command === "/bin/sh" && destination?.includes("git rev-parse"))
                return { exitCode: 0, stdout: `${cwd}/.git\n${"a".repeat(40)}\nHEAD\n` };
            if (invocation === "enhancer-ledger-publication") {
                assert.equal(files.get(`${directory}/identity`), identity);
                return publishFile(`${directory}/${draft}`, `${directory}/${name}`);
            }
            return command === "/bin/ln" ? publishFile(source, destination) : { exitCode: 0 };
        },
        taskFiles: {
            async list(_connection: unknown, directory: string) {
                return [...files.keys()]
                    .filter((file) => file.startsWith(`${directory}/`))
                    .map((file) => ({ fileName: file.slice(directory.length + 1), isFile: true }));
            },
            async read(_connection: HostConnection, file: string) {
                return readFile(file);
            },
            async readBase64(connection: HostConnection, path: string) {
                assert.equal(connection.hostId, target.hostId);
                binaryReads.push(path);
                return readFile(path);
            },
            async write(_connection: unknown, path: string, data: string) {
                files.set(path, data);
            },
            async writeBase64(_connection: HostConnection, path: string, data: string) {
                files.set(path, data);
            },
            async remove(_connection: unknown, path: string) {
                files.delete(path);
            },
        },
        async request(
            connection: HostConnection,
            method: string,
            params: { clientUserMessageId: string; cwd: string; cwds?: string[] },
        ) {
            assert.equal(connection.hostId, target.hostId);
            requests.push({ method, params });
            if (Object.hasOwn(hostOptions, method)) return hostOptions[method];
            if (method === "thread/start") {
                runDirectories.push(params.cwd);
                liveThread = { ...thread, cwd: params.cwd };
                return { thread: liveThread, model: "model", serviceTier: options?.threadSpeed };
            }
            if (method === "skills/list") {
                assert.notEqual(options?.skillEnabled, undefined);
                assert.equal(params.cwds?.length, 1);
                return {
                    data: [
                        {
                            skills: [
                                {
                                    name: skillName,
                                    path: `${params.cwds?.[0]}/${skillFile}`,
                                    enabled: options?.skillEnabled,
                                },
                            ],
                        },
                    ],
                };
            }
            assert.equal(method, "turn/start");
            if (options?.rejectFirstSend && !attempts.length) {
                attempts.push(params.clientUserMessageId);
                throw Object.assign(new Error("transport unavailable"), {
                    name: "NativeRequestUnsent",
                });
            }
            attempts.push(params.clientUserMessageId);
            if (options?.incompleteReceipt) return { turn: {} };
            if (options?.rejectFirstSend || options?.acknowledge)
                return { turn: { id: "first-accepted-turn" } };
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
            fresh: options?.fresh ?? (async () => owner),
            target: () => target,
            verify: async () => target,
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
        desktop,
        window,
        attempts,
        binaryReads,
        files,
        requests,
        target,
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

function runRequest(service: ReturnType<typeof createTodoService>) {
    const card = service.cards()[0];
    assert.ok(card);
    const { id, hostId, revision, sequence, storeId, accountScope, selection } = card;
    return {
        id,
        hostId,
        revision,
        sequence,
        storeId,
        accountScope,
        selection,
        operation: newRunOperation(sequence),
    };
}

async function saveDraft(state: ReturnType<typeof fixture>, value = referenceDraft) {
    const service = state.window();
    const { target } = state;
    await service.refresh(owner, [target.hostId]);
    const draft = await service.open(target);
    await draft.save({ ...value, hostId: target.hostId }, crypto.randomUUID());
    return { service, request: runRequest(service) };
}
