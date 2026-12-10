import { nextTick, shallowReactive } from "vue";
import { errorText } from "../../error-text.js";
import { cloudProjectKey } from "../../extensions/cloud-directory";
import type { CloudWriteResult } from "../../extensions/desktop/cloud-mutation";
import type { CloudProjectTargets } from "../../extensions/desktop/cloud-project-actions";
import { cloudDefaultProject } from "../browse/cloud-projects";
import { cloudProjectFacts, localProjectFacts, projectChoices } from "../browse/project-choices";
import type { CatalogProject } from "../browse/scope";
import type { BoardDialogPorts, BoardSnapshot, BoardWritePorts } from "../controller";
import { type BoardSession, cardSelector } from "../session";
import { matchesSession, matchesSessionEdit, type SessionChanges } from "../session-changes";
import type { Choice } from "../shared/selection";

interface AssignmentPorts
    extends BoardDialogPorts,
        Pick<BoardWritePorts, "busy" | "snapshot" | "invalidateSnapshot" | "load" | "render"> {
    projects(): CatalogProject[];
    changes: SessionChanges;
    accept(session: BoardSession): void;
    request(
        path: "/api/project/assign",
        body: { id: string; projectId: string; confirmed: true; revision: string },
    ): Promise<unknown>;
    request(
        path: "/api/cloud-project-targets",
        body: Pick<BoardSession, "id" | "sectionVersion">,
    ): Promise<unknown>;
    request(
        path: "/api/cloud-project-move",
        body: Pick<BoardSession, "id" | "sectionVersion"> & {
            projectId: string | null;
            previousProjectId: string | null;
        },
    ): Promise<unknown>;
}

export function createProjectAssignment(dialog: HTMLDialogElement, ports: AssignmentPorts) {
    const view = shallowReactive({
        thread: "",
        error: "",
        cloud: false,
        loading: false,
        active: false,
        project: null as string | null,
        options: [] as Choice[],
    });
    const retry = new Map<string, string>();
    let selectedSession: BoardSession | undefined;
    let cloudTargets: CloudProjectTargets | undefined;
    let attempt = 0;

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
            session.projectAssignmentRevision &&
            !ports.changes.busy(ports.snapshot().accountScope, session) &&
            projectsFor(session).length
        );
    }

    function open(session: BoardSession) {
        if (ports.locked() || !canAssign(session)) return;
        selectedSession = session;
        const request = ++attempt;
        cloudTargets = undefined;
        view.active = true;
        view.cloud = session.source === "cloud";
        view.loading = view.cloud;
        view.thread = view.cloud
            ? session.title
            : `${session.title}\n${session.threadId}\n${session.cwd}`;
        view.error = "";
        view.project = null;
        view.options = [];
        if (!view.cloud) selectLocalProject(session);
        dialog.showModal();
        ports.updateFilterLock();
        if (view.cloud) void loadCloudTargets(session, request);
    }

    function localOptions(session: BoardSession) {
        return projectChoices(
            projectsFor(session).map((item) => localProjectFacts(item)),
            ({ id }) => id,
        );
    }

    function selectLocalProject(session: BoardSession) {
        view.options = localOptions(session);
        const previous = retry.get(session.id);
        view.project =
            view.options.find(({ id }) => id === previous)?.id ?? view.options[0]?.id ?? null;
    }

    function choose(value: string) {
        if (!view.loading && !ports.saving() && view.options.some(({ id }) => id === value))
            view.project = value;
    }

    async function loadCloudTargets(session: BoardSession, request: number) {
        const scope = ports.snapshot().accountScope;
        const current = () =>
            dialog.open && attempt === request && ports.snapshot().accountScope === scope;
        try {
            const targets = (await ports.request("/api/cloud-project-targets", {
                id: session.id,
                sectionVersion: session.sectionVersion,
            })) as CloudProjectTargets;
            if (!current()) return;
            cloudTargets = targets;
            const options = projectChoices(targets.projects.map(cloudProjectFacts), ({ id }) => id);
            if (targets.canRemove) options.unshift({ id: cloudDefaultProject, name: "默认工作区" });
            view.options = options;
            if (!options.length) view.error = "App 当前没有可用于此会话的目标项目。";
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
        if (view.project !== null) return submitLocal(selected, view.project);
    }

    async function submitLocal(selected: BoardSession, projectId: string) {
        const revision = selected.projectAssignmentRevision;
        if (!revision) return;
        if (!projectsFor(selected).some((item) => item.id === projectId)) {
            view.error = "项目暂不可用，请刷新后重新选择。";
            return;
        }
        const scope = ports.snapshot().accountScope;
        const finish = ports.changes.patch(scope, selected, {
            projectId,
            projectIssue: null,
            projectAssignmentRevision: undefined,
        });
        ports.invalidateSnapshot();
        dialog.close();
        ports.render();
        void focusAfterSubmit(selected.id);
        try {
            await ports.request("/api/project/assign", {
                id: selected.id,
                projectId,
                confirmed: true,
                revision,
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
        const destination = targets.projects.find(({ id }) => id === view.project);
        if (!destination && !(targets.canRemove && view.project === cloudDefaultProject)) return;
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
            await moveCloudProject(selected, projectId, targets.current, scope);
        } catch (cause) {
            await reportCloudAssignment(scope, selected, placement, cause);
        } finally {
            finish();
            void ports.load();
        }
    }

    async function moveCloudProject(
        selected: BoardSession,
        projectId: string | null,
        previousProjectId: string | null,
        scope: BoardSnapshot["accountScope"],
    ) {
        const receipt = (await ports.request("/api/cloud-project-move", {
            id: selected.id,
            sectionVersion: selected.sectionVersion,
            projectId,
            previousProjectId,
        })) as CloudWriteResult;
        if (receipt.status !== "confirmed")
            throw new Error(
                receipt.status === "rejected"
                    ? receipt.message
                    : "App 尚未确认项目调整，请刷新查看。",
            );
        await ports.load();
        const current = ports.snapshot();
        if (
            current.accountScope === scope &&
            current.sessions.some((row) => matchesSessionEdit(selected, row))
        )
            ports.announce("已调整项目");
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
        if (
            snapshot.accountScope === scope &&
            (!row || matchesSessionEdit(selected, row)) &&
            row?.projectId !== placement
        )
            ports.announce(errorText(cause), true);
    }

    function acceptAssignment(selected: BoardSession, projectId: string) {
        retry.delete(selected.id);
        const current = ports.snapshot().sessions.find((row) => matchesSession(selected, row));
        if (current && current.projectAssignmentRevision === selected.projectAssignmentRevision)
            ports.accept({
                ...current,
                projectId,
                projectIssue: null,
                projectAssignmentRevision: undefined,
            });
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

    function update() {
        if (!dialog.open || !selectedSession || view.cloud) return;
        view.options = localOptions(selectedSession);
    }

    function guardCancel(event: Event) {
        if (ports.saving()) event.preventDefault();
    }

    function closed() {
        if (dialog.open) return;
        ++attempt;
        selectedSession = undefined;
        cloudTargets = undefined;
        view.active = false;
        view.loading = false;
        view.project = null;
        view.options = [];
        ports.dialogClosed();
    }

    return {
        canAssign,
        open,
        choose,
        update,
        submit,
        closed,
        guardCancel,
        view,
        saving: ports.saving,
    };
}
