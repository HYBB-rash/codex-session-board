import { errorText } from "../error-text.js";
import {
    defaultColumnSort,
    type SortPreference,
    todoSortColumn,
} from "../extensions/column-sort.js";
import { projectKey } from "../extensions/project-identity.js";
import type { TodoCard } from "../extensions/todo/service.js";
import {
    type TodoDeleteRequest,
    type TodoDeleteResult,
    type TodoOpenRequest,
    todoEditable,
} from "../extensions/todo/types.js";
import { type CatalogProject, type createBoardBrowse, hostValue } from "./browse/scope";
import type { BoardRequest, BoardWritePorts } from "./controller";
import type { ProjectTag } from "./shared/card/details";
import { sortColumnCards } from "./sorting";
import { createTodoRunSettings, type TodoRunSettings } from "./todo-run-settings";

export interface TodoPresentation extends TodoCard {
    key: string;
    title: string;
    excerpt: string;
    project: ProjectTag;
    unavailable: string;
    deleting: boolean;
    runSettings: TodoRunSettings | undefined;
}

export interface TodoColumnModel {
    cards: TodoPresentation[];
    preference: SortPreference;
    unavailable: string;
    handoffs: Record<string, string>;
}

interface TodoPorts extends Omit<BoardWritePorts, "busy"> {
    request: BoardRequest;
    browse: ReturnType<typeof createBoardBrowse>;
    locked(): boolean;
    deleted(card: TodoCard): void;
}

interface PendingDeletion {
    card: TodoCard;
    request: TodoDeleteRequest;
    readbackError?: string;
}

const unsupported = "此 Codex 版本暂不支持 TODO";
const offline = "目标主机离线，恢复连接后可继续";
const cardKey = ({ id, hostId }: Pick<TodoCard, "id" | "hostId">) => JSON.stringify([hostId, id]);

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
    const launches = new Map<string, "running" | "awaitingSnapshot">();
    const settings = createTodoRunSettings(ports.request, ports.render);
    const deleting = new Map<string, PendingDeletion>();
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

    function availability() {
        if (snapshot().todoSupported !== true) return unsupported;
        if (ports.locked()) return "等待当前操作完成";
        const host = state.host === "local" ? state.host : state.host.slice(5);
        if (state.host !== "all" && !hostConnected(host)) return offline;
        return "";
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

    function editable(card: TodoCard) {
        const key = cardKey(card);
        return !launches.has(key) && !deleting.has(key) && todoEditable(card.status);
    }

    function actionBlock(card: TodoCard) {
        if (snapshot().todoSupported !== true) return unsupported;
        if (card.offline || !hostConnected(card.hostId)) return offline;
        if (ports.locked()) return "等待当前操作完成";
        return "";
    }

    function model(prioritySort = false): TodoColumnModel | undefined {
        const { todos, todoSupported, todoHandoffs, columnSorts } = snapshot();
        if (todoSupported === undefined && !todos?.length) return;
        const visible = new Map((todos ?? []).map((card) => [cardKey(card), card]));
        for (const [key, { card }] of deleting) if (!visible.has(key)) visible.set(key, card);
        const preference = columnSorts?.[todoSortColumn] ?? defaultColumnSort;
        const cards = sortColumnCards([...visible.values()], preference, prioritySort);
        return {
            preference,
            unavailable: availability(),
            handoffs: todoHandoffs ?? {},
            cards: cards.flatMap((card) => {
                const project = projectFor(card);
                if (!matches(card, project)) return [];
                const key = cardKey(card);
                const unavailable = actionBlock(card);
                return [
                    {
                        ...card,
                        ...preview(card),
                        key,
                        status:
                            launches.has(key) && todoEditable(card.status)
                                ? "starting"
                                : card.status,
                        project,
                        unavailable,
                        deleting: deleting.has(key),
                        runSettings: todoEditable(card.status)
                            ? settings.view(card, !unavailable)
                            : undefined,
                    },
                ];
            }),
        };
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
        if (editable(card) && !actionBlock(card))
            void open({ id: card.id, hostId: card.hostId, revision: card.revision }, origin);
    }

    function showPendingWrite() {
        ports.invalidateSnapshot();
        ports.announce("");
        ports.render();
    }

    async function run(card: TodoCard) {
        if (!editable(card) || actionBlock(card) || opening) return;
        const request = settings.submission(card);
        if (!request) return;
        const key = cardKey(card);
        launches.set(key, "running");
        showPendingWrite();
        try {
            await ports.request("/api/todo/run", request);
        } catch (cause) {
            settings.invalidateOptions(card);
            ports.announce(errorText(cause), true);
        } finally {
            launches.set(key, "awaitingSnapshot");
            ports.invalidateSnapshot();
            await ports.load();
        }
    }

    async function submitDeletion(deletion: PendingDeletion) {
        const { card, request, readbackError } = deletion;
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
        deleting.delete(cardKey(card));
        const failure = readbackError ?? "目标主机未删除这条 TODO，请重试";
        if (result.status === "deleted") ports.deleted(card);
        else ports.announce(result.status === "rejected" ? result.message : failure, true);
        ports.invalidateSnapshot();
        ports.render();
        void ports.load();
    }

    async function remove(card: TodoCard) {
        if (!editable(card) || actionBlock(card) || opening) return;
        const { id, hostId, revision, sequence } = card;
        const request = { id, hostId, revision, sequence, operation: crypto.randomUUID() };
        const deletion: PendingDeletion = { card, request };
        deleting.set(cardKey(card), deletion);
        showPendingWrite();
        return submitDeletion(deletion);
    }

    function update() {
        if (settings.update(snapshot().todos ?? [], hostConnected))
            ports.announce("TODO 已更新，请复核最新运行设置", true);
        for (const [key, phase] of launches) if (phase === "awaitingSnapshot") launches.delete(key);
        for (const deletion of deleting.values())
            if (deletion.readbackError !== undefined) void submitDeletion(deletion);
    }

    return {
        model,
        create,
        edit,
        run,
        remove,
        update,
        reset: settings.reset,
        hostConnected,
        canCreateProject,
    };
}
