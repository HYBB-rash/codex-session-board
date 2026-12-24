import { nextTick, shallowReactive } from "vue";
import type { CloudDraftTarget } from "../../../extensions/desktop/cloud-composer.js";
import type { DraftInput, DraftResult } from "../../../extensions/drafts.js";
import { type LiveText, readText, searchTerms } from "../../../i18n/core.js";
import { diagnosticText, displayDiagnostic, localizedError } from "../../../i18n/diagnostics.js";
import { targetText } from "../../../i18n/target.js";
import { cloudProjectFilter, isCloudProjectFilter } from "../../browse/cloud-projects";
import { cloudProjectFacts, localProjectFacts, projectChoices } from "../../browse/project-choices";
import type { CatalogProject, createBoardBrowse, HostOption } from "../../browse/scope";
import type { BoardDialogPorts, BoardSnapshot, BoardWritePorts } from "../../controller";
import { tryBrowserStorage } from "../../shared/browser-storage";
import type { Choice } from "../../shared/selection";

type DraftRequest = DraftInput & { projectId: string };

interface TargetPorts extends BoardDialogPorts, BoardWritePorts {
    browse: ReturnType<typeof createBoardBrowse>;
    setCreating(value: boolean): void;
    dragActive(): boolean;
    editorOpen(): boolean;
    request(path: "/api/new" | "/api/new/reset", body: DraftInput): Promise<unknown>;
    request(path: "/api/cloud-new", body: CloudDraftTarget): Promise<unknown>;
}

const removedHost = () => targetText("removed");
const unavailable = (reason?: string) =>
    reason ? () => displayDiagnostic(reason) : () => targetText("unavailable");
const targetProject = (project?: CatalogProject) =>
    project?.origin === "targetServer" || project?.origin === "targetLegacy";
const nativeDraftKey = (projectId: string) => `native-draft-operation:${projectId}`;

const targetHints = {
    codex: () => targetText("codex"),
    work: () => targetText("work"),
};

function pickerHint(projects: CatalogProject[], available: boolean) {
    if (available) return targetHints.codex;
    const reasons = new Set(projects.map((project) => project.createError || ""));
    const reason = reasons.size === 1 ? [...reasons][0] : "";
    return reason ? () => displayDiagnostic(reason) : () => targetText("unsupported");
}

export function createBoardNewTarget(
    dialog: HTMLDialogElement,
    recoveryDialog: HTMLDialogElement,
    ports: TargetPorts,
) {
    const { catalog, filters } = ports.browse;
    const { hostOptions, hostProjects, hostName } = catalog;
    const { state: scope } = filters;
    const view = shallowReactive({
        active: false,
        host: "",
        project: null as string | null,
        hosts: [] as Choice[],
        projects: [] as Choice[],
        hostLocked: false,
        cloudEnabled: false,
        mode: "codex" as "codex" | "work",
        available: false,
        hint: () => targetText("existing"),
    });
    const recovery = shallowReactive({ message: "" as LiveText, restarting: false });
    const draftRequests = new Map<string, string>();
    const nativeOperations = new Map<string, string>();
    let recoveryDraft: DraftRequest | undefined;
    let opening = false;

    function canCreateSessionProject(item: CatalogProject) {
        if (item.canCreate === false || item.pendingDeletion === true) return false;
        if (!targetProject(item)) return true;
        const connection = ports
            .snapshot()
            .health.remoteConnections?.find((entry) => entry.hostId === item.hostId);
        return connection?.connected === true && connection.catalog?.cached === false;
    }

    function optionsForHost(keepSelection = false) {
        const projects = hostProjects(view.host);
        const available = projects.filter(canCreateSessionProject);
        const options = projectChoices(
            available.map((item) => localProjectFacts(item)),
            ({ id }) => id,
        );
        if (view.host === "local")
            options.unshift({
                id: "",
                keywords: searchTerms(targetText.catalog.local),
                get name() {
                    return targetText("local");
                },
            });
        view.projects = options;
        if (!keepSelection) view.project = options[0]?.id ?? null;
        validateTarget(pickerHint(projects, options.length > 0));
    }

    function selectHost(value: string) {
        if (view.hostLocked || !view.hosts.some(({ id }) => id === value)) return;
        view.host = value;
        optionsForHost();
    }

    function validateTarget(hint = targetHints[view.mode]) {
        view.available = view.projects.some(({ id }) => id === view.project);
        if (!view.available) view.project = null;
        view.hint = !view.available && view.projects.length ? () => targetText("choose") : hint;
    }

    function selectProject(value: string) {
        if (!view.projects.some(({ id }) => id === value)) return;
        view.project = value;
        validateTarget();
    }

    function cloudOptions(selected?: string | null) {
        const projects = ports.snapshot().cloudProjects ?? [];
        view.projects = [
            {
                id: "",
                keywords: searchTerms(targetText.catalog.defaultWorkspace),
                get name() {
                    return targetText("defaultWorkspace");
                },
            },
            ...projectChoices(projects.map(cloudProjectFacts), ({ id }) => id),
        ];
        const scoped = projects.find(({ id }) => cloudProjectFilter(id) === scope.project);
        view.project = selected ?? scoped?.id ?? (isCloudProjectFilter(scope.project) ? null : "");
        validateTarget();
    }

    function selectMode(mode: string) {
        if (mode !== "codex" && (mode !== "work" || !view.cloudEnabled)) return;
        const selected = view.mode === "codex" ? undefined : view.project;
        view.mode = mode;
        if (mode === "codex") initialProject();
        else cloudOptions(selected);
    }

    function initialProject() {
        const inProject =
            scope.project.startsWith("project:") && !isCloudProjectFilter(scope.project);
        if (inProject) view.project = scope.project.slice("project:".length);
        optionsForHost(inProject);
    }

    function openSelectedProject() {
        const projectId = scope.project.slice("project:".length);
        if (!hostProjects(scope.host).some((item) => item.id === projectId))
            return ports.announce(() => targetText("refresh"), true);
        void create({ projectId });
    }

    async function showPicker(hosts: HostOption[]) {
        if (!hosts.length) return ports.announce(removedHost, true);
        view.hosts = hosts.map((item) => ({
            id: item.value,
            get name() {
                return hostName(item);
            },
        }));
        const preferred = filters.selectedHost();
        view.host = hosts.find((item) => item.value === preferred)?.value ?? hosts[0]?.value ?? "";
        view.hostLocked = scope.host !== "all";
        view.active = true;
        view.cloudEnabled = ports.snapshot().cloudEnabled === true;
        view.mode = "codex";
        initialProject();
        opening = true;
        await nextTick();
        opening = false;
        if (!dialog.isConnected || ports.locked()) {
            view.active = false;
            return;
        }
        dialog.showModal();
        ports.updateFilterLock();
    }

    function open() {
        if (opening || ports.saving() || ports.locked()) return;
        if (scope.host.startsWith("host:") && !registered(scope.host)) {
            ports.announce(removedHost, true);
            return;
        }
        if (ports.snapshot().cloudEnabled !== true) {
            if (scope.host !== "all" && scope.project.startsWith("project:"))
                return openSelectedProject();
            if (scope.host === "local") return void create(null);
        }
        void showPicker(availableHosts(scope.host));
    }

    function registered(value: string) {
        const registry = ports.snapshot().health.remoteRegistry ?? [];
        return registry.some((item) => `host:${item.hostId}` === value);
    }

    function availableHosts(host: string) {
        return hostOptions().filter(
            (item) =>
                (item.value === "local" || registered(item.value)) &&
                (host === "all" || item.value === host),
        );
    }

    function submit() {
        if (!dialog.open || !view.available || view.project === null) return;
        if (view.mode !== "codex") return submitCloud(view.mode);
        const selected = view.project;
        if (!selected && view.host !== "local") return;
        if (!availableHosts(scope.host).some(({ value }) => value === view.host))
            return ports.announce(removedHost, true);
        if (selected && !view.projects.some(({ id }) => id === selected))
            return ports.announce(() => targetText("refresh"), true);
        dialog.close();
        void create(selected ? { projectId: selected } : null);
    }

    function submitCloud(mode: CloudDraftTarget["mode"]) {
        const projectId = view.project || null;
        dialog.close();
        void createCloud({ mode, projectId });
    }

    async function createCloud(draft: CloudDraftTarget) {
        if (ports.busy() || ports.dragActive() || ports.editorOpen()) return;
        ports.setCreating(true);
        ports.invalidateSnapshot();
        ports.render();
        try {
            if ((await ports.request("/api/cloud-new", draft)) !== true)
                throw localizedError(() => targetText("failed"));
        } catch (error) {
            ports.announce(diagnosticText(error), true);
        } finally {
            ports.setCreating(false);
            ports.render();
            await ports.load();
        }
    }

    function closed() {
        if (!dialog.open) view.active = false;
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

    function recover(draft: DraftRequest, reason: LiveText) {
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
            ports.announce(unavailable(item.createError), true);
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
            const message = diagnosticText(cause);
            if (body?.operationId)
                recover(body, () => targetText("incomplete", { message: readText(message) }));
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
        recover(pending, () => displayDiagnostic(result.error ?? ""));
    }

    function receive(result: DraftResult, draft: DraftRequest | null, remote?: boolean) {
        if (draft && result.pending) return recoverPending(result, draft);
        if (result.registration) {
            ports.announce(() => targetText("register"));
            return;
        }
        if (draft) {
            if (draft.operationId) clearNativeOperation(draft.projectId);
            draftRequests.delete(draft.projectId);
        }
        ports.announce(
            draft?.operationId || draft?.requestId || remote
                ? () => targetText("remote")
                : () => targetText("requested"),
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
            recovery.message = diagnosticText(cause);
        } finally {
            ports.setCreating(false);
            recovery.restarting = false;
        }
    }

    function updatePicker(snapshot: BoardSnapshot) {
        if (!dialog.open && !opening) return;
        view.cloudEnabled = snapshot.cloudEnabled === true;
        if (view.mode === "codex") {
            view.hosts = availableHosts(scope.host).map((item) => ({
                id: item.value,
                get name() {
                    return hostName(item);
                },
            }));
            if (!view.hosts.some(({ id }) => id === view.host)) {
                view.projects = [];
                view.available = false;
                view.hint = () => targetText("host");
                return;
            }
            optionsForHost(true);
            return;
        }
        if (!view.cloudEnabled) {
            dialog.close();
            return ports.announce(() => targetText("disabled"), true);
        }
        const selected = view.project;
        if (selected && !snapshot.cloudProjects?.some(({ id }) => id === selected)) {
            dialog.close();
            return ports.announce(() => targetText("project"), true);
        }
        cloudOptions(selected);
    }

    function update(snapshot: BoardSnapshot) {
        for (const draft of snapshot.pendingDrafts ?? [])
            draftRequests.set(draft.project, draft.requestId);
        updatePicker(snapshot);
    }

    return {
        view,
        open,
        selectHost,
        selectProject,
        selectMode,
        submit,
        closed,
        recovery,
        resume,
        update,
    };
}
