import { errorText } from "../error-text.js";
import {
    defaultColumnSort,
    type SortPreference,
    todoSortColumn,
} from "../extensions/column-sort.js";
import { projectKey } from "../extensions/project-identity.js";
import type { TodoDraftWrite } from "../extensions/todo/draft-write.js";
import type { TodoCard } from "../extensions/todo/service.js";
import {
    type TodoDeleteRequest,
    type TodoDeleteResult,
    type TodoOpenRequest,
    todoEditable,
} from "../extensions/todo/types.js";
import { type CatalogProject, type createBoardBrowse, hostValue } from "./browse/scope";
import type { BoardRequest, BoardSnapshot, BoardWritePorts } from "./controller";
import type { ProjectTag } from "./shared/card/details";
import { sortColumnCards } from "./sorting";
import { createTodoRunSettings, type TodoRunSettings } from "./todo-run-settings";

export interface TodoPresentation extends TodoCard {
    key: string;
    title: string;
    excerpt: string;
    project: ProjectTag;
    unavailable: string;
    saving: boolean;
    runSettings: TodoRunSettings | undefined;
}

export interface TodoColumnModel {
    cards: TodoPresentation[];
    running: TodoPresentation[];
    recovery: { key: string; title: string; restore(origin: HTMLElement): void }[];
    preference: SortPreference;
    unavailable: string;
    handoffs: Record<string, string>;
}

interface TodoPorts extends Omit<BoardWritePorts, "busy"> {
    request: BoardRequest;
    browse: ReturnType<typeof createBoardBrowse>;
    locked(): boolean;
    deleted(card: TodoCard): void;
    displaySnapshot(): BoardSnapshot;
}

interface PendingDeletion {
    card: TodoCard;
    request: TodoDeleteRequest;
    readbackError?: string;
}

const unsupported = "此 Codex 版本暂不支持 TODO";
const offline = "目标主机离线，恢复连接后可继续";
const busy = "等待当前操作完成";
const cardKey = ({ id, hostId }: Pick<TodoCard, "id" | "hostId">) => JSON.stringify([hostId, id]);
const pendingRun = (card: TodoCard) => !todoEditable(card.status);

function preview({ preview, attachmentCount }: TodoCard) {
    const prompt = preview.trim();
    const line = prompt.split(/\r?\n/, 1)[0] ?? "";
    const title = line.slice(0, 88).trimEnd();
    return {
        title: title || (attachmentCount > 0 ? "仅附件" : "TODO"),
        excerpt: prompt.slice(title.length).trimStart(),
    };
}

function projectMatches(id: string, card: TodoCard) {
    return id === card.projectId || id === projectKey(card.hostId, card.projectId);
}

export function createBoardTodos(ports: TodoPorts) {
    const { browse, snapshot } = ports;
    const {
        catalog,
        filters: { state },
    } = browse;
    const launches = new Map<
        string,
        { card: TodoCard; settled: boolean; acknowledged: boolean; message?: string }
    >();
    const settings = createTodoRunSettings(ports.request, ports.render);
    const deleting = new Map<string, PendingDeletion>();
    const drafts = new Map<string, TodoDraftWrite>();
    const reading = new Set<string>();
    let opening = false;

    function hostConnected(hostId: string) {
        const { health } = snapshot();
        return hostId === "local"
            ? health.connected !== false
            : health.remoteConnections?.some(
                  (host) => host.hostId === hostId && host.connected === true,
              ) === true;
    }

    function canCreateProject(project: CatalogProject) {
        return (
            project.canCreate !== false &&
            project.cached !== true &&
            project.pendingDeletion !== true &&
            hostConnected(project.hostId ?? "local")
        );
    }

    function selectedHostOffline() {
        const host = state.host;
        return host !== "all" && !hostConnected(host === "local" ? host : host.slice(5));
    }

    function availability(card?: TodoCard) {
        if (snapshot().todoSupported !== true) return unsupported;
        if (!card && ports.locked()) return busy;
        const disconnected = card
            ? card.offline || !hostConnected(card.hostId)
            : selectedHostOffline();
        if (disconnected) return offline;
        return card && ports.locked() ? busy : "";
    }

    function projectFor(card: TodoCard): ProjectTag {
        const { projectCatalog } = snapshot();
        const host = catalog
            .hostOptions()
            .find((option) => (option.hostId ?? "local") === card.hostId);
        const hostLabel = host ? catalog.hostName(host) : card.hostId;
        const item = projectCatalog.items.find(
            (entry) => (entry.hostId ?? "local") === card.hostId && projectMatches(entry.id, card),
        );
        const label = item ? catalog.projectLabel(item) : card.projectId ? card.cwd : "默认工作区";
        const summary = `${hostLabel} · ${label}`;
        return { label, summary, pending: false, info: [summary, `工作目录：${card.cwd}`] };
    }

    function matches(card: TodoCard, project: ProjectTag) {
        if (state.host !== "all" && state.host !== hostValue(card.hostId, card.hostId === "local"))
            return false;
        if (state.search)
            return `${card.preview} ${project.summary} ${card.cwd}`
                .toLowerCase()
                .includes(state.query.trim().toLowerCase());
        if (state.project === "all") return true;
        if (state.project === "default") return card.projectId === null;
        return projectMatches(state.project.slice("project:".length), card);
    }

    function canEdit(card: TodoCard) {
        const key = cardKey(card);
        if (launches.has(key) || deleting.has(key) || draftPending(key) || pendingRun(card))
            return false;
        return !availability(card);
    }

    function draftPending(key: string) {
        const write = drafts.get(key);
        return (
            !!write &&
            write.kind !== "failed" &&
            write.card.accountScope === snapshot().accountScope
        );
    }

    function model(prioritySort = false): TodoColumnModel | undefined {
        const {
            todos,
            todoSupported,
            todoHandoffs = {},
            columnSorts,
            accountScope,
        } = ports.displaySnapshot();
        if (todoSupported === undefined && !todos?.length) return;
        const visible = new Map((todos ?? []).map((card) => [cardKey(card), card]));
        projectDrafts(visible, accountScope);
        for (const key of deleting.keys()) visible.delete(key);
        for (const key of Object.keys(todoHandoffs)) visible.delete(key);
        const preference = columnSorts?.[todoSortColumn] ?? defaultColumnSort;
        const cards: TodoPresentation[] = sortColumnCards(
            [...visible.values()],
            preference,
            prioritySort,
        ).flatMap(presentation);
        return {
            preference,
            unavailable: availability(),
            handoffs: todoHandoffs,
            cards: cards.filter((card) => !pendingRun(card)),
            running: cards.filter(pendingRun),
            recovery: recoveryModel(accountScope),
        };
    }

    function projectDrafts(visible: Map<string, TodoCard>, accountScope: string | undefined) {
        for (const [key, { card, kind }] of drafts) {
            if (card.accountScope !== accountScope || kind === "failed") continue;
            const previous = visible.get(key);
            if (previous && previous.sequence >= card.sequence) continue;
            visible.set(key, {
                ...card,
                priority: previous?.priority,
                priorityRevision: previous?.priorityRevision,
            });
        }
    }

    function presentation(card: TodoCard) {
        const project = projectFor(card);
        if (!matches(card, project)) return [];
        const key = cardKey(card);
        const saving = draftPending(key);
        const unavailable = availability(card);
        const status = launches.has(key) && todoEditable(card.status) ? "starting" : card.status;
        return {
            ...card,
            ...preview(card),
            key,
            status,
            project,
            unavailable,
            saving,
            runSettings:
                todoEditable(status) && !saving ? settings.view(card, !unavailable) : undefined,
        };
    }

    function recoveryModel(accountScope: string | undefined): TodoColumnModel["recovery"] {
        return [...drafts.entries()].flatMap(([key, { kind, operation, card }]) => {
            if (
                kind !== "failed" ||
                card.accountScope !== accountScope ||
                !matches(card, projectFor(card))
            )
                return [];
            return {
                key,
                title: preview(card).title,
                restore: (origin: HTMLElement) =>
                    void open(
                        { hostId: card.hostId, recover: { operation, accountScope } },
                        origin,
                    ),
            };
        });
    }

    async function open(body: TodoOpenRequest, origin: HTMLElement) {
        if (opening) return;
        opening = true;
        try {
            ports.announce("");
            await ports.request("/api/todo/open", body, origin);
        } catch (cause) {
            ports.announce(errorText(cause), true);
        } finally {
            opening = false;
        }
    }

    function create(projectId: string | null, hostId: string, origin: HTMLElement) {
        if (!availability() && hostConnected(hostId)) void open({ hostId, projectId }, origin);
    }

    function edit(card: TodoCard, origin: HTMLElement) {
        if (canEdit(card))
            void open({ id: card.id, hostId: card.hostId, revision: card.revision }, origin);
    }

    function showPendingWrite() {
        ports.invalidateSnapshot();
        ports.announce("");
        ports.render();
    }

    async function run(card: TodoCard) {
        if (!canEdit(card) || opening) return;
        const request = settings.submission(card);
        if (!request) return;
        const key = cardKey(card);
        const attempt: NonNullable<ReturnType<typeof launches.get>> = {
            card,
            settled: false,
            acknowledged: false,
        };
        launches.set(key, attempt);
        showPendingWrite();
        try {
            const result = (await ports.request("/api/todo/run", request)) as { status?: string };
            attempt.acknowledged = Boolean(result?.status && result.status !== "retry");
        } catch (cause) {
            settings.invalidateOptions(card);
            attempt.message = errorText(cause);
        } finally {
            attempt.settled = true;
            ports.invalidateSnapshot();
            await ports.load();
        }
    }

    async function submitDeletion(deletion: PendingDeletion) {
        const { request, readbackError } = deletion;
        const checking = readbackError !== undefined;
        delete deletion.readbackError;
        let result: TodoDeleteResult;
        try {
            result = (await ports.request(
                checking ? "/api/todo/delete-status" : "/api/todo/delete",
                request,
            )) as TodoDeleteResult;
        } catch (cause) {
            deletion.readbackError = readbackError ?? errorText(cause);
            if (!checking) return submitDeletion(deletion);
            return;
        }
        finishDeletion(deletion, result, readbackError);
    }

    function finishDeletion(
        deletion: PendingDeletion,
        result: TodoDeleteResult,
        readbackError?: string,
    ) {
        const { card } = deletion;
        const key = cardKey(card);
        if (deleting.get(key) !== deletion) return;
        deleting.delete(key);
        const failure = readbackError ?? "目标主机未删除这条 TODO，请重试";
        if (result.status === "deleted") ports.deleted(card);
        else ports.announce(result.status === "rejected" ? result.message : failure, true);
        ports.invalidateSnapshot();
        ports.render();
        void ports.load();
    }

    async function remove(card: TodoCard) {
        if (!canEdit(card) || opening) return;
        const { id, hostId, revision, sequence, accountScope, storeId } = card;
        const request = {
            id,
            hostId,
            revision,
            sequence,
            accountScope,
            storeId,
            operation: crypto.randomUUID(),
        };
        const deletion: PendingDeletion = { card, request };
        deleting.set(cardKey(card), deletion);
        showPendingWrite();
        return submitDeletion(deletion);
    }

    function update() {
        const { todos = [], todoHandoffs, accountScope } = snapshot();
        if (settings.update(todos, hostConnected))
            ports.announce("TODO 已更新，请复核最新运行设置", true);
        const current = new Map(todos.map((card) => [cardKey(card), card]));
        for (const [key, attempt] of launches) {
            const live = current.get(key);
            if (todoHandoffs?.[key] || launchObserved(attempt, live, accountScope)) {
                launches.delete(key);
                if (
                    live?.accountScope === attempt.card.accountScope &&
                    !pendingRun(live) &&
                    attempt.message &&
                    !todoHandoffs?.[key]
                )
                    ports.announce(live.message ?? attempt.message, true);
            }
        }
        updateDeletions(accountScope);
        updateDrafts(current, accountScope);
    }

    function updateDeletions(accountScope: string | undefined) {
        for (const deletion of deleting.values()) {
            if (accountScope && deletion.card.accountScope !== accountScope)
                deleting.delete(cardKey(deletion.card));
            else if (deletion.readbackError !== undefined) void submitDeletion(deletion);
        }
    }

    function launchObserved(
        attempt: NonNullable<ReturnType<typeof launches.get>>,
        live: TodoCard | undefined,
        accountScope: string | undefined,
    ) {
        if (accountScope && attempt.card.accountScope !== accountScope) return true;
        return (
            live &&
            (pendingRun(live) ||
                live.sequence > attempt.card.sequence ||
                (attempt.settled && !attempt.acknowledged && !availability(live)))
        );
    }

    function updateDrafts(current: Map<string, TodoCard>, accountScope: string | undefined) {
        for (const [key, write] of drafts) {
            if (write.card.accountScope !== accountScope) drafts.delete(key);
            else updateDraft(key, write, current.get(key));
        }
    }

    function updateDraft(key: string, write: TodoDraftWrite, live?: TodoCard) {
        const online = hostConnected(write.card.hostId);
        const synchronized = live ? live.sequence >= write.card.sequence : online;
        if (write.kind === "saved" && synchronized) drafts.delete(key);
        if (write.kind === "checking" && online) readDraftStatus(key, write);
    }

    function readDraftStatus(key: string, { card, operation }: TodoDraftWrite) {
        if (reading.has(key)) return;
        reading.add(key);
        void ports
            .request("/api/todo/open", {
                hostId: card.hostId,
                recover: { accountScope: card.accountScope, operation, check: true },
            })
            .catch(() => {})
            .finally(() => reading.delete(key));
    }

    function draftWrite(write: TodoDraftWrite) {
        if (write.card.accountScope !== snapshot().accountScope) return;
        const key = cardKey(write.card);
        if (write.kind !== "save" && drafts.get(key)?.operation !== write.operation) return;
        drafts.set(key, write);
        ports.invalidateSnapshot();
        ports.announce(write.kind === "failed" ? write.message : "", write.kind === "failed");
        ports.render();
    }

    return {
        model,
        create,
        edit,
        run,
        remove,
        update,
        draftWrite,
        reset: settings.reset,
        hostConnected,
        canCreateProject,
    };
}
