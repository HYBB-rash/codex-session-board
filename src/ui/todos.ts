import type { TodoCard, TodoOpenRequest } from "../extensions/todo/types.js";
import type { CatalogProject, mountBoardBrowse } from "./browse/scope";
import type { BoardRequest, BoardSnapshot } from "./controller";
import type { ProjectTag } from "./shared/card/details";

export interface TodoPresentation extends TodoCard {
    key: string;
    title: string;
    excerpt: string;
    project: ProjectTag;
    unavailable: string;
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
}

const unsupported = "此 Codex 版本暂不支持 TODO";
const offline = "目标主机离线，恢复连接后可继续";
const cardKey = ({ id, hostId }: Pick<TodoCard, "id" | "hostId">) => JSON.stringify([hostId, id]);

export const todoEditable = (status: TodoCard["status"]) =>
    status === "draft" || status === "retry";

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
    const { state } = browse.filters;
    const pending = new Set<string>();
    const refreshing = new Set<string>();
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
        const host = browse
            .hostOptions()
            .find((option) => (option.hostId ?? "local") === card.hostId);
        const hostLabel = host ? browse.hostName(host) : card.hostId;
        const item = projectCatalog.items.find(
            (entry) => (entry.hostId ?? "local") === card.hostId && projectMatches(entry.id, card),
        );
        const label = item ? browse.projectLabel(item) : card.projectId ? card.cwd : "默认工作区";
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
        return !pending.has(cardKey(card)) && todoEditable(card.status);
    }

    function actionBlock(card: TodoCard) {
        if (snapshot().todoSupported !== true) return unsupported;
        if (card.offline) return offline;
        if (ports.locked()) return "等待当前操作完成";
        return "";
    }

    function model(): TodoColumnModel | undefined {
        const { todos, todoSupported, todoHandoffs } = snapshot();
        if (todoSupported === undefined && !todos?.length) return;
        const cards = [...(todos ?? [])].sort((left, right) => right.updatedAt - left.updatedAt);
        return {
            unavailable: availability(),
            handoffs: todoHandoffs ?? {},
            cards: cards.flatMap((card) => {
                const project = projectFor(card);
                if (!matches(card, project)) return [];
                const key = cardKey(card);
                return [
                    {
                        ...card,
                        ...preview(card),
                        key,
                        status:
                            pending.has(key) && todoEditable(card.status)
                                ? "starting"
                                : card.status,
                        project,
                        unavailable: actionBlock(card),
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
        pending.add(key);
        ports.invalidateSnapshot();
        ports.announce("");
        ports.render();
        try {
            await ports.request("/api/todo/run", { id, hostId, revision });
        } catch (cause) {
            ports.announce(errorMessage(cause), true);
        } finally {
            refreshing.add(key);
            ports.invalidateSnapshot();
            await ports.load();
        }
    }

    function update() {
        for (const key of refreshing) pending.delete(key);
        refreshing.clear();
    }

    return { model, create, edit, run, update, hostConnected, canCreateProject };
}
