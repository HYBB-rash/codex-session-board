import {
    type TodoCard,
    type TodoDeleteRequest,
    type TodoDeleteResult,
    type TodoOpenRequest,
    todoEditable,
} from "../extensions/todo/types.js";
import type { CatalogProject, mountBoardBrowse } from "./browse/scope";
import type { BoardRequest, BoardSnapshot } from "./controller";
import type { ProjectTag } from "./shared/card/details";
import { groupByPriority } from "./sorting";

export interface TodoPresentation extends TodoCard {
    key: string;
    title: string;
    excerpt: string;
    project: ProjectTag;
    unavailable: string;
    deleting: boolean;
}

export interface TodoColumnModel {
    cards: TodoPresentation[];
    unavailable: string;
    handoffs: Record<string, string>;
}

interface TodoPorts {
    request: BoardRequest;
    snapshot(): BoardSnapshot;
    browse: ReturnType<typeof mountBoardBrowse>;
    locked(): boolean;
    announce(message: string, error?: boolean): void;
    render(): void;
    invalidateSnapshot(): void;
    load(): Promise<void>;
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

function errorMessage(cause: unknown) {
    return cause instanceof Error ? cause.message : String(cause);
}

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
    return (
        id === card.projectId ||
        (card.hostId !== "local" &&
            id === `target:${JSON.stringify([card.hostId, "targetServer", card.projectId])}`)
    );
}

export function createBoardTodos(ports: TodoPorts) {
    const { browse, snapshot } = ports;
    const {
        catalog,
        filters: { state },
    } = browse;
    const launches = new Map<string, "running" | "awaitingSnapshot">();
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
        if (
            state.host !== "all" &&
            state.host !== (card.hostId === "local" ? "local" : `host:${card.hostId}`)
        )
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
        const { todos, todoSupported, todoHandoffs } = snapshot();
        if (todoSupported === undefined && !todos?.length) return;
        const visible = new Map((todos ?? []).map((card) => [cardKey(card), card]));
        for (const [key, { card }] of deleting) if (!visible.has(key)) visible.set(key, card);
        const cards = [...visible.values()].sort((left, right) => right.updatedAt - left.updatedAt);
        return {
            unavailable: availability(),
            handoffs: todoHandoffs ?? {},
            cards: groupByPriority(cards, prioritySort).flatMap((card) => {
                const project = projectFor(card);
                if (!matches(card, project)) return [];
                const key = cardKey(card);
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
                        unavailable: actionBlock(card),
                        deleting: deleting.has(key),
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
            ports.announce(errorMessage(cause), true);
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

    async function run(card: TodoCard) {
        if (!editable(card) || actionBlock(card) || opening) return;
        const { id, hostId, revision } = card;
        const key = cardKey(card);
        launches.set(key, "running");
        ports.invalidateSnapshot();
        ports.announce("");
        ports.render();
        try {
            await ports.request("/api/todo/run", { id, hostId, revision });
        } catch (cause) {
            ports.announce(errorMessage(cause), true);
        } finally {
            launches.set(key, "awaitingSnapshot");
            ports.invalidateSnapshot();
            await ports.load();
        }
    }

    function finishDeletion(card: TodoCard, result: TodoDeleteResult, message: string) {
        deleting.delete(cardKey(card));
        if (result.status === "deleted") ports.deleted(card);
        else ports.announce(result.status === "rejected" ? result.message : message, true);
        ports.invalidateSnapshot();
        ports.render();
        void ports.load();
    }

    async function confirmDeletion(deletion: PendingDeletion) {
        const message = deletion.readbackError;
        if (message === undefined) return;
        delete deletion.readbackError;
        let result: TodoDeleteResult;
        try {
            result = (await ports.request(
                "/api/todo/delete-status",
                deletion.request,
            )) as TodoDeleteResult;
        } catch {
            deletion.readbackError = message;
            return;
        }
        finishDeletion(deletion.card, result, message);
    }

    async function remove(card: TodoCard) {
        if (!editable(card) || actionBlock(card) || opening) return;
        const { id, hostId, revision, sequence } = card;
        const request = { id, hostId, revision, sequence, operation: crypto.randomUUID() };
        const deletion: PendingDeletion = { card, request };
        deleting.set(cardKey(card), deletion);
        ports.invalidateSnapshot();
        ports.announce("");
        ports.render();
        let result: TodoDeleteResult;
        try {
            result = (await ports.request("/api/todo/delete", request)) as TodoDeleteResult;
        } catch (cause) {
            deletion.readbackError = errorMessage(cause);
            return confirmDeletion(deletion);
        }
        finishDeletion(card, result, "目标主机未删除这条 TODO，请重试");
    }

    function update() {
        for (const [key, phase] of launches) if (phase === "awaitingSnapshot") launches.delete(key);
        for (const deletion of deleting.values()) void confirmDeletion(deletion);
    }

    return { model, create, edit, run, remove, update, hostConnected, canCreateProject };
}
