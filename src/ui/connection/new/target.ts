import { nextTick, shallowReactive } from "vue";
import { errorText } from "../../../error-text.js";
import type { CloudDraftTarget } from "../../../extensions/desktop/cloud-composer.js";
import type { DraftInput, DraftResult } from "../../../extensions/drafts.js";
import { cloudProjectFilter, labelledCloudProjects } from "../../browse/cloud-projects";
import type { CatalogProject, createBoardBrowse, HostOption } from "../../browse/scope";
import type { BoardDialogPorts, BoardSnapshot, BoardWritePorts } from "../../controller";
import { tryBrowserStorage } from "../../shared/browser-storage";
import type { createBoardTodos } from "../../todos";

type DraftRequest = DraftInput & { projectId: string };

interface TargetPorts extends BoardDialogPorts, BoardWritePorts {
    browse: ReturnType<typeof createBoardBrowse>;
    todo: Pick<
        ReturnType<typeof createBoardTodos>,
        "create" | "canCreateProject" | "hostConnected"
    >;
    setCreating(value: boolean): void;
    dragActive(): boolean;
    editorOpen(): boolean;
    request(path: "/api/new" | "/api/new/reset", body: DraftInput): Promise<unknown>;
    request(path: "/api/cloud-new", body: CloudDraftTarget): Promise<unknown>;
}

const removedHost = "这台主机已移除，不能在这里新建会话。";
const unavailable = "当前项目暂不可新建，请刷新并核对目标主机。";
const hostId = (value: string) => (value === "local" ? value : value.slice("host:".length));
const targetProject = (project?: CatalogProject) =>
    project?.origin === "targetServer" || project?.origin === "targetLegacy";
const nativeDraftKey = (projectId: string) => `native-draft-operation:${projectId}`;

function pickerHint(projects: CatalogProject[], available: boolean, todo: boolean) {
    if (todo)
        return available
            ? "TODO 会保存为草稿，点击卡片上的「运行」才开始执行。"
            : "此主机没有可用于 TODO 的项目。";
    if (available) return "打开原生输入页后核对主机和目录。由你发送第一句话，才会创建会话。";
    const reasons = new Set(projects.map((project) => project.createError || ""));
    const reason = reasons.size === 1 ? [...reasons][0] : "";
    return reason || "此主机没有支持新建会话的项目。已有项目与会话仍可查看。";
}

export function createBoardNewTarget(
    dialog: HTMLDialogElement,
    host: HTMLSelectElement,
    project: HTMLSelectElement,
    recoveryDialog: HTMLDialogElement,
    ports: TargetPorts,
) {
    const { catalog, filters } = ports.browse;
    const { hostOptions, hostProjects, hostName, projectLabel } = catalog;
    const { state: scope } = filters;
    const view = shallowReactive({
        todo: false,
        cloudEnabled: false,
        mode: "codex" as "codex" | CloudDraftTarget["mode"],
        available: false,
        hint: "使用客户端中已登记的项目。不会发送输入。",
    });
    const recovery = shallowReactive({ message: "", restarting: false });
    const draftRequests = new Map<string, string>();
    const nativeOperations = new Map<string, string>();
    let recoveryDraft: DraftRequest | undefined;
    let todoOrigin: HTMLElement | undefined;
    let opening = false;

    function canCreateSessionProject(item: CatalogProject) {
        if (item.canCreate === false || item.pendingDeletion === true) return false;
        if (!targetProject(item)) return true;
        const connection = ports
            .snapshot()
            .health.remoteConnections?.find((entry) => entry.hostId === item.hostId);
        return connection?.connected === true && connection.catalog?.cached === false;
    }

    function optionsForHost() {
        if (view.mode !== "codex") return cloudOptions();
        const projects = hostProjects(host.value);
        const options = projects
            .filter(todoOrigin ? ports.todo.canCreateProject : canCreateSessionProject)
            .map((item) => new Option(projectLabel(item), item.id));
        if (host.value === "local")
            options.unshift(new Option(todoOrigin ? "默认工作区" : "本机默认工作区", ""));
        project.replaceChildren(...options);
        project.required = host.value !== "local";
        view.available = options.length > 0;
        view.hint = pickerHint(projects, view.available, view.todo);
    }

    function cloudOptions(selected?: string) {
        const projects = view.mode === "chat" ? (ports.snapshot().cloudProjects ?? []) : [];
        const options = [
            new Option("默认工作区", ""),
            ...labelledCloudProjects(projects).map(({ id, label }) => new Option(label, id)),
        ];
        if (
            options.length !== project.options.length ||
            options.some(
                ({ value, text }, index) =>
                    value !== project.options[index]?.value ||
                    text !== project.options[index]?.text,
            )
        )
            project.replaceChildren(...options);
        const scoped = scope.search
            ? undefined
            : projects.find(({ id }) => cloudProjectFilter(id) === scope.project);
        project.value = selected ?? scoped?.id ?? "";
        project.required = false;
        view.available = true;
        view.hint = "在原生输入页发送第一句话后创建会话。";
    }

    function selectMode(mode: string) {
        if (mode !== "codex" && (!view.cloudEnabled || (mode !== "chat" && mode !== "work")))
            return;
        view.mode = mode;
        optionsForHost();
    }

    function selectedProject(host: string, id: string, forTodo = false) {
        return hostProjects(host).find(
            (item) => item.id === id && (!forTodo || ports.todo.canCreateProject(item)),
        );
    }

    function openSelectedProject(origin?: HTMLElement) {
        const item = selectedProject(scope.host, scope.project.slice("project:".length));
        if (!item) return ports.announce("项目暂不可用，请刷新后重新选择。", true);
        if (origin && !ports.todo.canCreateProject(item))
            return ports.announce("项目暂不支持新建 TODO，请核对目标主机。", true);
        openDraft(item.id, item.hostId ?? "local", origin);
    }

    function openDraft(projectId: string | null, selectedHost: string, origin?: HTMLElement) {
        if (origin) ports.todo.create(projectId, selectedHost, origin);
        else void create(projectId === null ? null : { projectId });
    }

    async function showPicker(hosts: HostOption[], origin?: HTMLElement) {
        if (!hosts.length) {
            ports.announce(origin ? "没有可用的 TODO 执行主机。" : removedHost, true);
            return;
        }
        host.replaceChildren(...hosts.map((item) => new Option(hostName(item), item.value)));
        host.disabled = scope.host !== "all";
        todoOrigin = origin;
        view.todo = Boolean(origin);
        view.cloudEnabled = !origin && ports.snapshot().cloudEnabled === true;
        view.mode = "codex";
        optionsForHost();
        if (!scope.search && scope.project.startsWith("project:")) {
            const selected = scope.project.slice("project:".length);
            if ([...project.options].some((option) => option.value === selected))
                project.value = selected;
        }
        opening = true;
        await nextTick();
        opening = false;
        if (!dialog.isConnected || ports.locked()) return;
        dialog.showModal();
        ports.updateFilterLock();
    }

    function open(origin?: HTMLElement) {
        if (opening || ports.saving() || ports.locked()) return;
        if (scope.host.startsWith("host:") && !registered(scope.host)) {
            ports.announce(removedHost, true);
            return;
        }
        if (!origin && ports.snapshot().cloudEnabled === true) {
            void showPicker(availableHosts(scope.host, false));
            return;
        }
        if (!scope.search && scope.host !== "all" && scope.project.startsWith("project:"))
            return openSelectedProject(origin);
        if (scope.host === "local") return openDraft(null, "local", origin);
        void showPicker(availableHosts(scope.host, Boolean(origin)), origin);
    }

    function registered(value: string) {
        const registry = ports.snapshot().health.remoteRegistry ?? [];
        return registry.some((item) => `host:${item.hostId}` === value);
    }

    function availableHosts(host: string, todo: boolean) {
        return hostOptions().filter(
            (item) =>
                (item.value === "local" || registered(item.value)) &&
                (host === "all" || item.value === host) &&
                (!todo || ports.todo.hostConnected(hostId(item.value))),
        );
    }

    function submit() {
        if (!dialog.open || !view.available || !project.reportValidity()) return;
        if (view.mode !== "codex") return submitCloud(view.mode);
        const selected = project.value;
        if (!selected && host.value !== "local") return;
        if (selected && !selectedProject(host.value, selected, Boolean(todoOrigin)))
            return ports.announce("项目暂不可用，请刷新后重新选择。", true);
        const origin = todoOrigin;
        todoOrigin = undefined;
        dialog.close();
        openDraft(selected || null, hostId(host.value), origin);
    }

    function submitCloud(mode: CloudDraftTarget["mode"]) {
        const draft: CloudDraftTarget =
            mode === "work"
                ? { mode, projectId: null }
                : { mode, projectId: project.value || null };
        dialog.close();
        void createCloud(draft);
    }

    async function createCloud(draft: CloudDraftTarget) {
        if (ports.busy() || ports.dragActive() || ports.editorOpen()) return;
        ports.setCreating(true);
        ports.invalidateSnapshot();
        ports.render();
        try {
            if ((await ports.request("/api/cloud-new", draft)) !== true)
                throw new Error("原生输入页尚未打开，请重试。");
        } catch (error) {
            ports.announce(errorText(error), true);
        } finally {
            ports.setCreating(false);
            ports.render();
            await ports.load();
        }
    }

    function closed() {
        if (!dialog.open) todoOrigin = undefined;
        ports.dialogClosed();
    }

    function clearNativeOperation(projectId: string) {
        nativeOperations.delete(projectId);
        tryBrowserStorage(() => sessionStorage.removeItem(nativeDraftKey(projectId)));
    }

    function draftInput(draft: DraftRequest, item: CatalogProject | undefined): DraftRequest {
        const { projectId, operationId, requestId } = draft;
        if (projectId.startsWith("target:") || targetProject(item) || operationId) {
            if (operationId) return { projectId, operationId };
            const key = nativeDraftKey(projectId);
            const operation =
                nativeOperations.get(projectId) ||
                tryBrowserStorage(() => sessionStorage.getItem(key)) ||
                crypto.randomUUID();
            nativeOperations.set(projectId, operation);
            tryBrowserStorage(() => sessionStorage.setItem(key, operation));
            return { projectId, operationId: operation };
        }
        const legacyRequest = requestId || draftRequests.get(projectId);
        return legacyRequest ? { projectId, requestId: legacyRequest } : { projectId };
    }

    function recover(draft: DraftRequest, reason: string) {
        recoveryDraft = draft;
        recovery.message = reason;
        recoveryDialog.showModal();
    }

    async function create(draft: DraftRequest | null) {
        if (ports.busy() || ports.dragActive() || ports.editorOpen()) return;
        const item = ports
            .snapshot()
            .projectCatalog.items.find(({ id }) => id === draft?.projectId);
        if (item && !canCreateSessionProject(item)) {
            ports.announce(item.createError || unavailable, true);
            return;
        }
        const body = draft && draftInput(draft, item);
        ports.setCreating(true);
        ports.invalidateSnapshot();
        ports.render();
        try {
            const result = (await ports.request("/api/new", body ?? {})) as DraftResult;
            receive(result, body, item?.remote);
        } catch (cause) {
            const message = errorText(cause);
            if (body?.operationId)
                recover(body, `新建尚未完成，请核对客户端和目标后重试。${message}`);
            ports.announce(message, true);
        } finally {
            ports.setCreating(false);
            ports.render();
            await ports.load();
        }
    }

    function recoverPending(result: DraftResult, draft: DraftRequest) {
        const pending = draft.operationId
            ? draft
            : { ...draft, requestId: result.requestId || draft.requestId };
        if (pending.requestId) draftRequests.set(pending.projectId, pending.requestId);
        recover(pending, result.error ?? "");
    }

    function receive(result: DraftResult, draft: DraftRequest | null, remote?: boolean) {
        if (draft && result.pending) return recoverPending(result, draft);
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

    async function resume(restart: boolean) {
        const draft = recoveryDraft;
        if (!draft || !recoveryDialog.open) return;
        if (!restart) {
            recoveryDialog.close();
            return create(draft);
        }
        if (ports.busy()) return;
        const { projectId, operationId, requestId } = draft;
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
            await create({ projectId });
        } catch (cause) {
            recovery.message = errorText(cause);
        } finally {
            ports.setCreating(false);
            recovery.restarting = false;
        }
    }

    function updateCloudPicker(snapshot: BoardSnapshot) {
        if (view.todo || (!dialog.open && !opening)) return;
        view.cloudEnabled = snapshot.cloudEnabled === true;
        if (view.mode === "codex") return;
        if (!view.cloudEnabled) {
            dialog.close();
            return ports.announce("当前工作区的云端会话未启用。", true);
        }
        if (view.mode !== "chat") return;
        const selected = project.value;
        if (selected && !snapshot.cloudProjects?.some(({ id }) => id === selected)) {
            dialog.close();
            return ports.announce("云端项目已不可用，请重新选择。", true);
        }
        cloudOptions(selected);
    }

    function update(snapshot: BoardSnapshot) {
        for (const draft of snapshot.pendingDrafts ?? [])
            draftRequests.set(draft.project, draft.requestId);
        updateCloudPicker(snapshot);
    }

    return { view, open, optionsForHost, selectMode, submit, closed, recovery, resume, update };
}
