import { nextTick, shallowReactive } from "vue";
import { errorText } from "../../error-text.js";
import { cloudProjectKey } from "../../extensions/cloud-directory";
import type { CloudWriteResult } from "../../extensions/desktop/cloud-mutation";
import type { CloudProjectTargets } from "../../extensions/desktop/cloud-project-actions";
import { cloudDefaultProject, labelledCloudProjects } from "../browse/cloud-projects";
import type { CatalogProject } from "../browse/scope";
import type { BoardDialogPorts, BoardSnapshot, BoardWritePorts } from "../controller";
import { type BoardSession, cardSelector } from "../session";
import { matchesSession, type SessionChanges } from "../session-changes";

interface AssignmentPorts
    extends BoardDialogPorts,
        Pick<BoardWritePorts, "busy" | "snapshot" | "invalidateSnapshot" | "load" | "render"> {
    projects(): CatalogProject[];
    projectLabel(project: CatalogProject): string;
    changes: SessionChanges;
    accept(session: BoardSession): void;
    request(
        path: "/api/project/assign",
        body: { id: string; projectId: string; confirmed: true },
    ): Promise<unknown>;
    request(path: "/api/cloud-project-targets", body: { id: string }): Promise<unknown>;
    request(
        path: "/api/cloud-project-move",
        body: { id: string; projectId: string | null; previousProjectId: string | null },
    ): Promise<unknown>;
}

export function createProjectAssignment(
    dialog: HTMLDialogElement,
    project: HTMLSelectElement,
    ports: AssignmentPorts,
) {
    const view = shallowReactive({ thread: "", error: "", cloud: false, loading: false });
    const retry = new Map<string, string>();
    let selectedSession: BoardSession | undefined;
    let cloudTargets: CloudProjectTargets | undefined;

    function projectsFor(session: BoardSession) {
        return ports
            .projects()
            .filter(
                (item) =>
                    item.origin === "targetServer" &&
                    item.hostId === session.hostId &&
                    !item.pendingDeletion &&
                    item.paths?.length === 1 &&
                    item.paths[0] === session.cwd,
            );
    }

    function canAssign(session: BoardSession) {
        if (session.source === "cloud")
            return (
                session.canChangeCloudProject === true &&
                !ports.changes.busy(ports.snapshot().accountScope, session)
            );
        return !!(
            session.remote &&
            session.catalogCurrent &&
            session.ordinary &&
            !session.archived &&
            !session.readOnly &&
            session.canOpen !== false &&
            !session.projectId &&
            !ports.changes.busy(ports.snapshot().accountScope, session) &&
            projectsFor(session).length
        );
    }

    function open(session: BoardSession) {
        if (ports.locked() || !canAssign(session)) return;
        selectedSession = session;
        cloudTargets = undefined;
        view.cloud = session.source === "cloud";
        view.loading = view.cloud;
        view.thread = view.cloud
            ? session.title
            : `${session.title}\n${session.threadId}\n${session.cwd}`;
        view.error = "";
        if (view.cloud) project.replaceChildren();
        else selectLocalProject(session);
        dialog.showModal();
        ports.updateFilterLock();
        if (view.cloud) void loadCloudTargets(session);
    }

    function selectLocalProject(session: BoardSession) {
        const available = projectsFor(session);
        project.replaceChildren(
            ...available.map((item) => new Option(ports.projectLabel(item), item.id)),
        );
        const previous = retry.get(session.id);
        if (previous && available.some(({ id }) => id === previous)) project.value = previous;
    }

    async function loadCloudTargets(session: BoardSession) {
        const scope = ports.snapshot().accountScope;
        const current = () =>
            dialog.open && selectedSession === session && ports.snapshot().accountScope === scope;
        try {
            const targets = (await ports.request("/api/cloud-project-targets", {
                id: session.id,
            })) as CloudProjectTargets;
            if (!current()) return;
            cloudTargets = targets;
            const options = labelledCloudProjects(targets.projects).map(
                ({ id, label }) => new Option(label, id),
            );
            if (targets.canRemove) options.unshift(new Option("默认工作区", cloudDefaultProject));
            if (options.length) project.replaceChildren(new Option("选择目标位置", ""), ...options);
            else view.error = "App 当前没有可用于此会话的目标项目。";
        } catch (cause) {
            if (current()) view.error = errorText(cause);
        } finally {
            if (current()) view.loading = false;
        }
    }

    async function submit() {
        const selected = selectedSession;
        if (!selected || !dialog.open || view.loading || ports.busy()) return;
        if (view.cloud) return submitCloud(selected, cloudTargets);
        if (!projectsFor(selected).some((item) => item.id === project.value)) {
            view.error = "项目暂不可用，请刷新后重新选择。";
            return;
        }
        const projectId = project.value;
        const scope = ports.snapshot().accountScope;
        const finish = ports.changes.patch(scope, selected, { projectId, projectIssue: null });
        ports.invalidateSnapshot();
        dialog.close();
        ports.render();
        void focusAfterSubmit(selected.id);
        try {
            await ports.request("/api/project/assign", {
                id: selected.id,
                projectId,
                confirmed: true,
            });
            if (ports.snapshot().accountScope === scope) acceptAssignment(selected, projectId);
        } catch (cause) {
            ports.invalidateSnapshot();
            await ports.load();
            if (ports.snapshot().accountScope === scope)
                reportAssignment(selected, projectId, cause);
        } finally {
            finish();
            void ports.load();
        }
    }

    async function submitCloud(selected: BoardSession, targets?: CloudProjectTargets) {
        if (!targets) return;
        const destination = targets.projects.find(({ id }) => id === project.value);
        if (!destination && !(targets.canRemove && project.value === cloudDefaultProject)) return;
        const scope = ports.snapshot().accountScope;
        const projectId = destination?.id ?? null;
        const placement = destination ? cloudProjectKey(destination.id) : null;
        const finish = ports.changes.patch(scope, selected, {
            projectId: placement,
            cloudProject: destination?.title ?? "",
        });
        ports.invalidateSnapshot();
        dialog.close();
        ports.render();
        void focusAfterSubmit(selected.id);
        try {
            await moveCloudProject(selected.id, projectId, targets.current);
            await ports.load();
            if (ports.snapshot().accountScope === scope) ports.announce("已调整项目");
        } catch (cause) {
            await reportCloudAssignment(scope, selected, placement, cause);
        } finally {
            finish();
            void ports.load();
        }
    }

    async function moveCloudProject(
        id: string,
        projectId: string | null,
        previousProjectId: string | null,
    ) {
        const receipt = (await ports.request("/api/cloud-project-move", {
            id,
            projectId,
            previousProjectId,
        })) as CloudWriteResult;
        if (receipt.status !== "confirmed")
            throw new Error(
                receipt.status === "rejected"
                    ? receipt.message
                    : "App 尚未确认项目调整，请刷新查看。",
            );
    }

    async function reportCloudAssignment(
        scope: BoardSnapshot["accountScope"],
        selected: BoardSession,
        placement: string | null,
        cause: unknown,
    ) {
        ports.invalidateSnapshot();
        await ports.load();
        const snapshot = ports.snapshot();
        const row = snapshot.sessions.find((row) => matchesSession(selected, row));
        if (snapshot.accountScope === scope && row?.projectId !== placement)
            ports.announce(errorText(cause), true);
    }

    function acceptAssignment(selected: BoardSession, projectId: string) {
        retry.delete(selected.id);
        const current = ports.snapshot().sessions.find((row) => matchesSession(selected, row));
        if (current?.version === selected.version)
            ports.accept({ ...current, projectId, projectIssue: null });
        ports.announce("已分配项目");
    }

    function reportAssignment(selected: BoardSession, projectId: string, cause: unknown) {
        const current = ports.snapshot().sessions.find((row) => matchesSession(selected, row));
        if (current?.projectId === projectId) acceptAssignment(selected, projectId);
        else {
            retry.set(selected.id, projectId);
            ports.announce(errorText(cause), true);
        }
    }

    async function focusAfterSubmit(id: string) {
        await nextTick();
        const root = dialog.getRootNode() as ParentNode;
        const target =
            root.querySelector<HTMLElement>(`${cardSelector(id)} .card-title`) ??
            root.querySelector<HTMLElement>("#project-filter");
        target?.focus({ preventScroll: true });
    }

    function guardCancel(event: Event) {
        if (ports.saving()) event.preventDefault();
    }

    function closed() {
        if (dialog.open) return;
        selectedSession = undefined;
        cloudTargets = undefined;
        ports.dialogClosed();
    }

    return { canAssign, open, submit, closed, guardCancel, view, saving: ports.saving };
}
