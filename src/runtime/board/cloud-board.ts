import { errorText } from "../../error-text.js";
import type { CloudConversation, CloudDirectory } from "../../extensions/cloud-directory.js";
import type { CloudChange, CloudWriteResult } from "../../extensions/desktop/cloud-mutation.js";
import {
    matchesCloudChange,
    writableCloudOrigin,
} from "../../extensions/desktop/cloud-mutation.js";
import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import type { ConversationTarget } from "../../extensions/desktop/conversation-route.js";
import {
    accountKey,
    type DesktopAccount,
    type ThreadId,
} from "../../extensions/desktop/identity.js";
import type { BoardState } from "../../extensions/placement.js";
import { type CloudPriorityEdit, isPriority } from "../../extensions/priority-types.js";
import type { CardRecord, RecordWrite } from "../../extensions/records.js";
import type { BoardService } from "../../extensions/service.js";
import type { BoardRequest, BoardSnapshot } from "../../ui/controller.js";
import type { BoardSession, sessionRevision } from "../../ui/session.js";
import { reconcileCloudCatalog } from "./cloud-catalog.js";
import type { PendingCloudWrite } from "./cloud-write-journal.js";

type Owner = DesktopAccount & { accountScope: string };
interface CloudBoardPorts {
    owner(): Owner | undefined;
    publishGeneration?(generation?: string): void;
    pendingWrites?(scope: string): Promise<PendingCloudWrite[]>;
    settleWrite?(scope: string, receipt: string): Promise<void>;
    load(scope: string): Promise<Record<string, CardRecord>>;
    save(update: RecordWrite): Promise<void>;
}
type Snapshot = Pick<BoardSnapshot, "accountScope" | "states" | "sessions" | "archivedSessions">;
interface Visit {
    owner: Owner;
    generation: string;
    writing: Set<ThreadId>;
    unsettled: Map<ThreadId, CloudChange>;
    catalog?: CloudDirectory;
    pending?: Promise<void>;
    error?: string;
}

const prefix = '["chatgpt",';
const cardId = (scope: string, thread: string) => JSON.stringify(["chatgpt", scope, thread]);

function cloudSource(origin: CloudConversation["origin"]) {
    if (origin === "tpp") return "work";
    return origin === null ? "chat" : "unknown";
}

function pendingTitle(row: CloudConversation, change?: CloudChange) {
    return change?.kind === "rename" ? change.title : row.title;
}

function projectCard(
    scope: string,
    row: CloudConversation,
    catalog: CloudDirectory,
    states: Snapshot["states"],
    record?: CardRecord,
    pending: CloudChange | undefined = undefined,
    writes = false,
): BoardSession {
    const id = cardId(scope, row.id);
    const project = catalog.projects.find(({ id }) => id === row.projectId);
    const canWrite = writes && writableCloudOrigin(row.origin) && !pending;
    const version = record?.version ?? 0;
    const priority = {
        priority: record?.priority ?? undefined,
        priorityRevision: row.archived ? undefined : { storeId: scope, recordKey: id, version },
    };
    return {
        id,
        title: pendingTitle(row, pending),
        source: "cloud",
        cloudSource: cloudSource(row.origin),
        ...(project && { cloudProject: project.title }),
        projectId: row.projectId ? JSON.stringify(["chatgpt", row.projectId]) : null,
        archived: row.archived,
        canArchive: canWrite && !row.archived,
        canRestore: canWrite && row.archived,
        canRename: canWrite,
        ...(pending && { archivePending: true }),
        canOpen: true,
        canDefer: true,
        readOnly: row.archived,
        ...priority,
        threadId: row.id,
        accountScope: scope,
        updatedAt: row.updatedAt ?? 0,
        createdAt: row.createdAt,
        recentReplyAt: null,
        state: record?.state && Object.hasOwn(states, record.state) ? record.state : null,
        note: record?.note ?? "",
        deferReason: record?.deferred?.reason ?? null,
        version,
        inputVersion: 0,
        sectionVersion: id,
        manual: record?.manual ?? false,
    };
}

type CloudEdit = Partial<ReturnType<typeof sessionRevision>> & {
    state?: BoardState | null;
    note?: string;
    deferReason?: string;
};

function editedRecord(edit: CloudEdit, card: BoardSession, states: Snapshot["states"]): CardRecord {
    if (
        (edit.note !== undefined && typeof edit.note !== "string") ||
        !(
            edit.state === null ||
            (typeof edit.state === "string" && Object.hasOwn(states, edit.state))
        )
    )
        throw new Error("云端会话落位无效");
    if (
        edit.version !== card.version ||
        edit.inputVersion !== card.inputVersion ||
        edit.sectionVersion !== card.sectionVersion
    )
        throw new Error("云端会话已更新，请刷新");
    const reason = edit.state === "deferred" ? edit.deferReason?.trim() : undefined;
    if (edit.state === "deferred" && !reason) throw new Error("请填写待处理原因");
    return {
        state: edit.state,
        note: edit.note?.trim() ?? card.note,
        version: card.version + 1,
        inputVersion: card.inputVersion,
        manual: true,
        ...(card.priority && { priority: card.priority }),
        ...(reason && { deferred: { sectionVersion: card.id, reason } }),
    };
}

export function createCloudBoard(desktop: DesktopConnection, ports: CloudBoardPorts) {
    let visit: Visit | undefined;
    const current = () => {
        const owner = ports.owner();
        if (owner?.accountScope !== visit?.owner.accountScope) {
            visit = owner
                ? {
                      owner,
                      generation: crypto.randomUUID(),
                      writing: new Set(),
                      unsettled: new Map(),
                  }
                : undefined;
            ports.publishGeneration?.(visit?.generation);
        }
        return visit;
    };
    function assertVisit(expected: Visit) {
        if (current() !== expected) throw new Error("看板工作区已变更，请刷新");
    }

    async function confirmAccount(active: Visit) {
        const identity = await desktop.context();
        assertVisit(active);
        if (accountKey(identity) !== accountKey(active.owner))
            throw new Error("App 账号已变更，请刷新");
    }

    function refresh(expected: Visit) {
        if (expected.pending) return expected.pending;
        if (expected.writing.size > 0) return;
        const assertCurrent = () => assertVisit(expected);
        expected.pending = reconcileCloudCatalog(
            desktop,
            expected.owner,
            assertCurrent,
            expected.catalog,
        )
            .then(async (catalog) => {
                assertCurrent();
                await reconcileWrites(expected, catalog);
                assertCurrent();
                expected.catalog = catalog;
                delete expected.error;
            })
            .catch((error: unknown) => {
                assertCurrent();
                expected.error = errorText(error);
            })
            .finally(() => delete expected.pending);
        return expected.pending;
    }

    function acceptRow(catalog: CloudDirectory, row: CloudConversation) {
        const index = catalog.conversations.findIndex((entry) => entry.id === row.id);
        if (index < 0) catalog.conversations.push(row);
        else catalog.conversations[index] = row;
    }

    async function reconcileWrites(expected: Visit, catalog: CloudDirectory) {
        const saved = await ports.pendingWrites?.(expected.owner.accountScope);
        assertVisit(expected);
        const receipts = new Map(
            saved?.map(({ id, change, receipt }) => [id, { change, receipt }]),
        );
        for (const [id, { change }] of receipts) expected.unsettled.set(id, change);
        for (const [id, change] of expected.unsettled) {
            try {
                const row = await desktop.cloud({ action: "read", id }, expected.owner);
                assertVisit(expected);
                acceptRow(catalog, row);
                if (matchesCloudChange(change, row)) {
                    const receipt = receipts.get(id)?.receipt;
                    if (receipt) await ports.settleWrite?.(expected.owner.accountScope, receipt);
                    expected.unsettled.delete(id);
                }
            } catch {
                assertVisit(expected);
            }
        }
    }

    function target(id: string) {
        const active = current();
        const catalog = active?.catalog;
        if (!active || !catalog) throw new Error("当前工作区没有此云端会话");
        const row = catalog.conversations.find(
            (item) => cardId(active.owner.accountScope, item.id) === id,
        );
        if (!row) throw new Error("当前工作区没有此云端会话");
        return { active, catalog, row };
    }

    async function changeConversation(
        id: string,
        change: CloudChange,
        boardRoute: string,
    ): Promise<CloudWriteResult> {
        const { active, row } = target(id);
        if (active.writing.has(row.id) || active.unsettled.has(row.id))
            return { status: "pending" };
        active.writing.add(row.id);
        try {
            await active.pending;
            assertVisit(active);
            const result = await desktop.cloud(
                { action: "change", id: row.id, boardRoute, generation: active.generation, change },
                active.owner,
            );
            assertVisit(active);
            if (result.status === "pending") active.unsettled.set(row.id, change);
            else if (result.row && active.catalog) acceptRow(active.catalog, result.row);
            return result;
        } catch (error) {
            if (current() === active) active.unsettled.set(row.id, change);
            throw error;
        } finally {
            active.writing.delete(row.id);
        }
    }

    return {
        owns: (id: string) => id.startsWith(prefix),
        generation: () => current()?.generation,
        sync: () => {
            current();
        },
        invalidate: () => {
            visit = undefined;
            ports.publishGeneration?.();
        },
        async snapshot<T extends Snapshot>(base: T, force: boolean, writes = false) {
            const active = current();
            if (!active || active.owner.accountScope !== base.accountScope) return base;
            const scope = active.owner.accountScope;
            const [records] = await Promise.all([
                ports.load(scope),
                force || (!active.catalog && !active.error) ? refresh(active) : active.pending,
            ]);
            assertVisit(active);
            const catalog = active.catalog;
            const cloud =
                catalog?.conversations.map((row) =>
                    projectCard(
                        scope,
                        row,
                        catalog,
                        base.states,
                        records[cardId(scope, row.id)],
                        active.unsettled.get(row.id),
                        writes,
                    ),
                ) ?? [];
            return {
                ...base,
                cloudIssues: [...(catalog?.issues ?? []), ...(active.error ? [active.error] : [])],
                sessions: [...base.sessions, ...cloud.filter((row) => !row.archived)],
                archivedSessions: [
                    ...(base.archivedSessions ?? []),
                    ...cloud.filter((row) => row.archived),
                ],
            };
        },
        changeConversation,
        async priority(id: string, input: Partial<CloudPriorityEdit>) {
            const { active, row } = target(id);
            const account = active.owner.accountScope;
            if (row.archived || input.accountScope !== account)
                throw new Error("当前没有可修改优先级的云端会话");
            if (
                input.kind !== "cloud" ||
                input.storeId !== account ||
                input.recordKey !== id ||
                !isPriority(input.value)
            )
                throw new Error("云端优先级参数无效");
            const records = await ports.load(account);
            const previous = records[id] ?? { note: "", version: 0, inputVersion: 0 };
            if ((previous.priority ?? null) === input.value) return { ok: true };
            if (previous.version !== input.version) throw new Error("卡片已更新，请刷新后重试");
            await confirmAccount(active);
            await ports.save({
                account,
                id,
                expected: previous.version,
                record: { ...previous, version: previous.version + 1, priority: input.value },
            });
            assertVisit(active);
            return { ok: true };
        },
        async open(id: string, boardRoute?: string): Promise<ConversationTarget> {
            const { active, catalog, row } = target(id);
            const projectId = catalog.projects.some((project) => project.id === row.projectId)
                ? row.projectId
                : null;
            await desktop.cloud(
                { action: "open", id: row.id, projectId, ...(boardRoute && { boardRoute }) },
                active.owner,
            );
            assertVisit(active);
            const { accountId, userId } = active.owner;
            return { accountId, userId, threadId: row.id, projectId, cloud: true };
        },
        async edit(base: Snapshot, input: object, writes = false) {
            const active = current();
            const catalog = active?.catalog;
            if (!active || !catalog || base.accountScope !== active.owner.accountScope)
                throw new Error("看板工作区已变更，请刷新");
            const account = active.owner.accountScope;
            const edit = input as CloudEdit;
            const row = catalog.conversations.find((row) => cardId(account, row.id) === edit.id);
            if (!row || row.archived) throw new Error("当前没有可编辑的云端会话");
            const id = cardId(account, row.id);
            const records = await ports.load(account);
            const previous = projectCard(account, row, catalog, base.states, records[id]);
            const record = editedRecord(edit, previous, base.states);
            await confirmAccount(active);
            await ports.save({ account, id, expected: previous.version, record });
            assertVisit(active);
            return {
                ok: true,
                session: projectCard(account, row, catalog, base.states, record, undefined, writes),
            };
        },
    };
}

type CloudBoard = ReturnType<typeof createCloudBoard>;

async function requestArchive(
    cloud: CloudBoard,
    boardRoute: string,
    id: string,
    archived: boolean,
    body: object,
) {
    const { updatedAt } = body as { updatedAt?: unknown };
    if (archived && typeof updatedAt !== "number") throw new Error("请先刷新云端会话");
    const result = await cloud.changeConversation(
        id,
        { kind: "archive", archived, updatedAt: typeof updatedAt === "number" ? updatedAt : 0 },
        boardRoute,
    );
    if (result.status === "confirmed") return archived ? { item: { status: "archived" } } : {};
    const message =
        result.status === "rejected" ? result.message : "云端操作尚未确认，刷新后可继续核对";
    const pending = result.status !== "rejected";
    return archived
        ? { item: { status: pending ? "awaiting" : "rejected", message } }
        : { message, pending };
}

function requestRename(cloud: CloudBoard, boardRoute: string, id: string, body: object) {
    const { title, previousTitle } = body as { title?: unknown; previousTitle?: unknown };
    if (typeof title !== "string" || typeof previousTitle !== "string")
        throw new Error("会话标题无效");
    return cloud.changeConversation(
        id,
        { kind: "rename", title: title.trim(), previousTitle },
        boardRoute,
    );
}

function cloudRequest(
    cloud: CloudBoard,
    board: BoardService,
    boardRoute: string | undefined,
    id: string,
    path: string,
    body: object,
) {
    if (path === "/api/state") return cloud.edit(board.snapshot(), body, Boolean(boardRoute));
    if (path === "/api/priority") return cloud.priority(id, body);
    if (!boardRoute) throw new Error("请从桌面看板打开此云端操作");
    switch (path) {
        case "/api/cloud-rename":
            return requestRename(cloud, boardRoute, id, body);
        case "/api/archive":
        case "/api/archive-restore":
            return requestArchive(cloud, boardRoute, id, path === "/api/archive", body);
        default:
            throw new Error("此云端会话操作暂不可用");
    }
}

export function withCloudBoard(
    cloud: CloudBoard,
    board: BoardService,
    request: BoardRequest,
    boardRoute?: string,
): BoardRequest {
    return async (path, body, origin) => {
        if (path === "/api/sessions" || path === "/api/refresh") {
            await request(path, body, origin);
            return cloud.snapshot(board.snapshot(), path === "/api/refresh", Boolean(boardRoute));
        }
        const id = (body as { id?: unknown } | undefined)?.id;
        if (body && typeof id === "string" && cloud.owns(id))
            return cloudRequest(cloud, board, boardRoute, id, path, body);
        return request(path, body, origin);
    };
}
