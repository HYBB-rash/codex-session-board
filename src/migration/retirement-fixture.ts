import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Priority } from "../extensions/priority-types.js";

const account = JSON.stringify(["test-account", "test-user"]);
export const scope = createHash("sha256").update(account).digest("hex");
export const attachment = Buffer.from([0, 1, 2, 255, 13, 10]);
const digest = createHash("sha256").update(attachment).digest("hex");
const blob = `blob-${digest}-note_.bin`;

export function save(path: string, value: unknown) {
    writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
}

export function oldInstallation(t: TestContext) {
    const root = mkdtempSync(join(realpathSync(tmpdir()), "retirement-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const home = join(root, "codex");
    const board = join(root, "session-board");
    const archive = join(root, "archive");
    const todos = join(home, `enhancer-todos-v1-${scope}`);
    const tasks = join(home, `enhancer-tasks-v1-${scope}`);
    const priorities = join(home, `enhancer-priorities-v1-${scope}`);
    const store = randomUUID();
    const priorityStore = randomUUID();
    const taskStore = randomUUID();
    const id = randomUUID();
    const thread = randomUUID();
    const operation = `1.${randomUUID()}`;
    const messageId = randomUUID();
    const turnId = randomUUID();
    const worktreeRoot = join(home, "worktrees", `todo-${id}-${randomUUID()}`);
    const cwd = join(worktreeRoot, "checkout");
    const projectId = "test-project";
    const hostId = "local";
    const source = join(root, "project");
    const checkout = {
        cwd,
        gitDirectory: join(source, ".git"),
        commit: "a".repeat(40),
        ref: "HEAD",
    };
    for (const path of [todos, tasks, priorities, board, cwd])
        mkdirSync(path, { recursive: true, mode: 0o700 });
    writeFileSync(join(todos, "identity"), store);
    writeFileSync(join(priorities, "identity"), priorityStore);
    writeFileSync(join(tasks, "identity"), taskStore);
    writeFileSync(join(cwd, "user-file"), "not committed");
    writeFileSync(join(todos, blob), attachment);
    save(join(home, "auth.json"), { excluded: true });
    const attempt = { cwd, worktreeRoot, worktreeCheckout: checkout, operation };
    const dispatch = { ...attempt, messageId, threadId: thread };
    const handoff = { ...dispatch, turnId };
    const phases = [
        { kind: "draft" },
        { ...attempt, kind: "preparing", expiresAt: 0 },
        { ...dispatch, kind: "sending" },
        { ...dispatch, kind: "checking" },
        { ...handoff, kind: "placing" },
        { ...handoff, kind: "complete" },
    ];
    function record(todo: string, sequence: number, phase: object, revision = 1) {
        const text = `Draft ${todo}`;
        const row = {
            id: todo,
            sequence,
            revision,
            operation: randomUUID(),
            updatedAt: 120,
            target: { hostId, storeId: store, projectId, cwd: source },
            input: {
                hostId,
                cwd: source,
                text,
                persisted: text,
                document: { type: "doc" },
                attachments: [
                    {
                        name: "note?.bin",
                        digest,
                        kind: "file",
                        mime: "application/octet-stream",
                        byteLength: attachment.length,
                    },
                ],
                settings: {
                    model: null,
                    effort: null,
                    mode: "default",
                    permission: { mode: "auto" },
                    worktree: {
                        startingState: { type: "branch", branchName: "main" },
                        environmentConfigPath: null,
                    },
                },
            },
            phase,
            ...(sequence > 1 && {
                lastRun: { operation, revision: 1, selection: { model: null, serviceTier: null } },
            }),
        };
        save(join(todos, `${todo}.${sequence}.json`), row);
        return row;
    }
    function priority(kind: "todo" | "session", key: string, version: number, value: Priority) {
        const row = { operation: randomUUID(), version, value };
        save(join(priorities, `${kind}.${key}.${version}.json`), row);
        return row;
    }
    for (const [i, phase] of phases.entries()) record(id, i + 1, phase);
    const preparing = randomUUID();
    const deleted = randomUUID();
    for (const todo of [preparing, deleted]) {
        record(todo, 1, { kind: "draft" });
        record(todo, 2, { ...attempt, kind: "preparing", expiresAt: 0 });
    }
    record(deleted, 3, { kind: "retry", message: "rejected" });
    record(deleted, 4, { kind: "complete", deleted: true, threadId: "" }, 2);
    priority("todo", id, 1, "high");
    save(join(tasks, `${thread}.1.json`), {
        confirmedAt: 121,
        operation: randomUUID(),
        record: { version: 1, inputVersion: 0, note: "retained" },
    });
    const card = { id, hostId, accountScope: scope, storeId: store, status: "checking" };
    save(join(board, "todo-cache.json"), {
        [account]: [
            { card, pendingThread: thread },
            { card: { ...card, id: preparing, status: "starting" } },
        ],
    });
    save(join(board, "task-cache.json"), {
        [account]: [{ id: thread, hostId, accountScope: scope }],
    });
    save(join(board, "ledger.json"), {
        [account]: {
            batches: [],
            columnSorts: { todo: { version: 3 }, review: { version: 5 } },
            recentReplyColumns: { todo: true, blocked: true },
        },
    });
    save(join(board, "config.json"), { taskSidebar: true, recentResults: true });
    return {
        root,
        home,
        board,
        archive,
        todos,
        priorities,
        tasks,
        scope,
        store,
        priorityStore,
        taskStore,
        id,
        thread,
        messageId,
        turnId,
        cwd,
        hostId,
        projectId,
        blob,
        deleted,
        preparing,
        handoff,
        record,
        priority,
    };
}

export function evidence(sample: ReturnType<typeof oldInstallation>, digest: string) {
    const {
        hostId,
        scope,
        store,
        priorityStore,
        taskStore,
        thread,
        cwd,
        projectId,
        turnId,
        messageId,
    } = sample;
    const pages = [
        {
            cursor: null,
            nextCursor: "second",
            itemsView: "full",
            data: [{ id: "later", items: [] }],
        },
        {
            cursor: "second",
            nextCursor: null,
            itemsView: "full",
            data: [{ id: turnId, items: [{ type: "userMessage", clientId: messageId }] }],
        },
    ];
    return {
        digest,
        hostId,
        scope,
        stores: { todos: store, priorities: priorityStore, tasks: taskStore },
        epoch: "connected-1",
        writersStopped: true,
        draftsExported: true,
        threads: [{ id: thread, cwd, projectId, ephemeral: false, pages }],
    };
}
