import { shallowReactive } from "vue";
import type { CatalogProject } from "../../browse/scope";
import type { BoardSnapshot } from "../../controller";

interface DraftRequest {
    projectId: string;
    requestId?: string | undefined;
    operationId?: string;
}

type DraftInput = Partial<DraftRequest>;

interface NewSessionResult {
    ok?: boolean;
    pending?: boolean;
    registration?: boolean;
    requestId?: string;
    error?: string;
}

interface NewSessionPorts {
    snapshot(): BoardSnapshot;
    busy(): boolean;
    setCreating(value: boolean): void;
    dragActive(): boolean;
    editorOpen(): boolean;
    invalidateSnapshot(): void;
    request(
        path: "/api/new" | "/api/new/reset",
        body: DraftInput & { confirmed?: true },
    ): Promise<unknown>;
    announce(message: string, error?: boolean): void;
    render(): void;
    load(): Promise<void>;
}

const unavailable = "当前项目暂不可新建，请刷新并核对目标主机。";
const targetProject = (project?: CatalogProject) =>
    project?.origin === "targetServer" || project?.origin === "targetLegacy";

export function createBoardNewSession(recoveryDialog: HTMLDialogElement, ports: NewSessionPorts) {
    const draftRequests = new Map<string, string>();
    const nativeOperations = new Map<string, string>();
    const recovery = shallowReactive({ message: "", restarting: false });
    let recoveryDraft: DraftRequest | undefined;

    function canCreateProject(project?: CatalogProject) {
        if (!project || project.canCreate === false || project.pendingDeletion === true)
            return false;
        if (!targetProject(project)) return true;
        const host = ports
            .snapshot()
            .health.remoteConnections?.find((host) => host.hostId === project.hostId);
        return host?.connected === true && host.catalog?.cached === false;
    }

    function nativeOperation(projectId: string) {
        const key = `native-draft-operation:${projectId}`;
        let operation = nativeOperations.get(projectId);
        try {
            operation ||= sessionStorage.getItem(key) ?? undefined;
        } catch {}
        operation ||= crypto.randomUUID();
        nativeOperations.set(projectId, operation);
        try {
            sessionStorage.setItem(key, operation);
        } catch {}
        return operation;
    }

    function clearNativeOperation(projectId: string) {
        nativeOperations.delete(projectId);
        try {
            sessionStorage.removeItem(`native-draft-operation:${projectId}`);
        } catch {}
    }

    function recover(draft: DraftRequest, reason: string) {
        recoveryDraft = draft;
        recovery.message = reason;
        recoveryDialog.showModal();
    }

    function draftInput(
        { projectId, operationId, requestId }: DraftRequest,
        project?: CatalogProject,
    ): DraftRequest {
        if (projectId.startsWith("target:") || targetProject(project) || operationId)
            return { projectId, operationId: operationId || nativeOperation(projectId) };
        const legacyRequest = requestId || draftRequests.get(projectId);
        return legacyRequest ? { projectId, requestId: legacyRequest } : { projectId };
    }

    function reportCreateFailure(cause: unknown, draft: DraftRequest | null) {
        const message = cause instanceof Error ? cause.message : String(cause);
        if (draft?.operationId)
            recover(draft, `新建尚未完成，请核对客户端和目标后重试。${message}`);
        ports.announce(message, true);
    }

    async function create(request: string | DraftRequest | null) {
        if (ports.busy() || ports.dragActive() || ports.editorOpen()) return;
        const draft = typeof request === "string" ? { projectId: request } : request;
        const project = ports
            .snapshot()
            .projectCatalog.items.find((item) => item.id === draft?.projectId);
        if (project && !canCreateProject(project)) {
            ports.announce(project.createError || unavailable, true);
            return;
        }
        const body = draft && draftInput(draft, project);
        ports.setCreating(true);
        ports.invalidateSnapshot();
        ports.render();
        try {
            const result = (await ports.request("/api/new", body ?? {})) as NewSessionResult;
            receive(result, body, project?.remote);
        } catch (cause) {
            reportCreateFailure(cause, body);
        } finally {
            ports.setCreating(false);
            ports.render();
            await ports.load();
        }
    }

    function recoverPending(result: NewSessionResult, draft: DraftRequest) {
        const pending = draft.operationId
            ? draft
            : { ...draft, requestId: result.requestId || draft.requestId };
        if (pending.requestId) draftRequests.set(pending.projectId, pending.requestId);
        recover(pending, result.error ?? "");
    }

    function receive(result: NewSessionResult, draft: DraftRequest | null, remote?: boolean) {
        if (draft && result.pending) {
            recoverPending(result, draft);
            return;
        }
        if (result.registration) {
            ports.announce(
                "请在 Codex 确认目标目录。登记后若未进入输入页，回到看板重新打开同一项目。",
            );
            return;
        }
        if (draft) {
            if (draft.operationId) clearNativeOperation(draft.projectId);
            draftRequests.delete(draft.projectId);
        }
        ports.announce(
            draft?.operationId || draft?.requestId || remote
                ? "已请求打开远程原生输入页。请核对主机和目录，发送第一句话后才会创建会话；回到看板刷新可确认项目归属。"
                : "已发送新建会话页面打开请求。",
        );
    }

    function retry() {
        if (!recoveryDraft || !recoveryDialog.open) return;
        recoveryDialog.close();
        void create(recoveryDraft);
    }

    async function restart() {
        const recovering = recoveryDraft;
        if (ports.busy() || !recovering || !recoveryDialog.open) return;
        const { projectId, operationId, requestId } = recovering;
        recovery.restarting = true;
        ports.setCreating(true);
        ports.invalidateSnapshot();
        try {
            if (operationId) clearNativeOperation(projectId);
            else {
                await ports.request("/api/new/reset", { projectId, requestId, confirmed: true });
                draftRequests.delete(projectId);
            }
            recoveryDialog.close();
            ports.setCreating(false);
            await create(projectId);
        } catch (cause) {
            recovery.message = cause instanceof Error ? cause.message : String(cause);
        } finally {
            ports.setCreating(false);
            recovery.restarting = false;
        }
    }

    function update(snapshot: BoardSnapshot) {
        for (const draft of snapshot.pendingDrafts ?? [])
            draftRequests.set(draft.project, draft.requestId);
    }

    return { canCreateProject, create, update, recovery, retry, restart };
}
