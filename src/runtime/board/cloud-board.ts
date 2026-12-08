import { errorText } from "../../error-text.js";
import type { CloudConversation, CloudDirectory } from "../../extensions/cloud-directory.js";
import type { DesktopConnection } from "../../extensions/desktop/connection.js";
import { accountKey, type DesktopAccount } from "../../extensions/desktop/identity.js";
import type { BoardState } from "../../extensions/placement.js";
import type { CardRecord, RecordWrite } from "../../extensions/records.js";
import type { BoardService } from "../../extensions/service.js";
import type { BoardRequest, BoardSnapshot } from "../../ui/controller.js";
import type { BoardSession, sessionRevision } from "../../ui/session.js";
import { reconcileCloudCatalog } from "./cloud-catalog.js";

type Owner = DesktopAccount & { accountScope: string };
interface CloudBoardPorts {
    owner(): Owner | undefined;
    load(scope: string): Promise<Record<string, CardRecord>>;
    save(update: RecordWrite): Promise<void>;
}
type Snapshot = Pick<BoardSnapshot, "accountScope" | "states" | "sessions" | "archivedSessions">;
interface Visit {
    owner: Owner;
    catalog?: CloudDirectory;
    pending?: Promise<void>;
    error?: string;
}

const prefix = '["chatgpt",';
const cardId = (scope: string, thread: string) => JSON.stringify(["chatgpt", scope, thread]);

function projectCard(
    scope: string,
    row: CloudConversation,
    catalog: CloudDirectory,
    states: Snapshot["states"],
    record?: CardRecord,
): BoardSession {
    const id = cardId(scope, row.id);
    const project = catalog.projects.find(({ id }) => id === row.projectId);
    return {
        id,
        title: row.title,
        source: "cloud",
        cloudSource: row.origin === "tpp" ? "work" : row.origin === null ? "chat" : "unknown",
        ...(project && { cloudProject: project.title }),
        projectId: row.projectId ? JSON.stringify(["chatgpt", row.projectId]) : null,
        archived: row.archived,
        canOpen: true,
        canDefer: true,
        readOnly: row.archived,
        threadId: row.id,
        accountScope: scope,
        updatedAt: row.updatedAt ?? 0,
        createdAt: row.createdAt,
        recentReplyAt: null,
        state: record?.state && Object.hasOwn(states, record.state) ? record.state : null,
        note: record?.note ?? "",
        deferReason: record?.deferred?.reason ?? null,
        version: record?.version ?? 0,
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
        ...(reason && { deferred: { sectionVersion: card.id, reason } }),
    };
}

export function createCloudBoard(desktop: DesktopConnection, ports: CloudBoardPorts) {
    let visit: Visit | undefined;
    const current = () => {
        const owner = ports.owner();
        if (!owner) visit = undefined;
        else if (visit?.owner.accountScope !== owner.accountScope) visit = { owner };
        return visit;
    };
    function assertVisit(expected: Visit) {
        if (current() !== expected) throw new Error("看板工作区已变更，请刷新");
    }

    function refresh(expected: Visit) {
        if (expected.pending) return expected.pending;
        const assertCurrent = () => assertVisit(expected);
        expected.pending = reconcileCloudCatalog(
            desktop,
            expected.owner,
            assertCurrent,
            expected.catalog,
        )
            .then((catalog) => {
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

    return {
        owns: (id: string) => id.startsWith(prefix),
        sync: () => {
            current();
        },
        invalidate: () => {
            visit = undefined;
        },
        async snapshot<T extends Snapshot>(base: T, force: boolean) {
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
                    projectCard(scope, row, catalog, base.states, records[cardId(scope, row.id)]),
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
        async open(id: string, boardRoute?: string) {
            const active = current();
            const catalog = active?.catalog;
            if (!active || !catalog) throw new Error("当前工作区没有此云端会话");
            const row = catalog.conversations.find(
                (item) => cardId(active.owner.accountScope, item.id) === id,
            );
            if (!row) throw new Error("当前工作区没有此云端会话");
            const projectId = catalog.projects.some((project) => project.id === row.projectId)
                ? row.projectId
                : null;
            await desktop.cloud(
                { action: "open", id: row.id, projectId, ...(boardRoute && { boardRoute }) },
                active.owner,
            );
            assertVisit(active);
        },
        async edit(base: Snapshot, input: object) {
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
            const identity = await desktop.context();
            assertVisit(active);
            if (accountKey(identity) !== accountKey(active.owner))
                throw new Error("App 账号已变更，请刷新");
            await ports.save({ account, id, expected: previous.version, record });
            assertVisit(active);
            return { ok: true, session: projectCard(account, row, catalog, base.states, record) };
        },
    };
}

export function withCloudBoard(
    cloud: ReturnType<typeof createCloudBoard>,
    board: BoardService,
    request: BoardRequest,
): BoardRequest {
    return async (path, body, origin) => {
        if (path === "/api/sessions" || path === "/api/refresh") {
            await request(path, body, origin);
            return cloud.snapshot(board.snapshot(), path === "/api/refresh");
        }
        const id = (body as { id?: unknown } | undefined)?.id;
        if (typeof id === "string" && cloud.owns(id)) {
            if (path === "/api/state" && body) return cloud.edit(board.snapshot(), body);
            throw new Error("此云端会话操作暂不可用");
        }
        return request(path, body, origin);
    };
}
