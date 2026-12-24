import { nextTick, shallowReactive } from "vue";
import { diagnosticText } from "../../i18n/diagnostics.js";
import { targetText } from "../../i18n/target.js";
import { localProjectFacts, projectChoices } from "../browse/project-choices";
import type { CatalogProject } from "../browse/scope";
import type { BoardDialogPorts, BoardWritePorts } from "../controller";
import { type BoardSession, cardSelector, sessionTitle } from "../session";
import { matchesSession, type SessionChanges } from "../session-changes";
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
}

export function createProjectAssignment(dialog: HTMLDialogElement, ports: AssignmentPorts) {
    const view = shallowReactive({
        thread: (): string => "",
        unavailable: false,
        active: false,
        project: null as string | null,
        options: [] as Choice[],
    });
    const retry = new Map<string, string>();
    let selectedSession: BoardSession | undefined;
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
        if (session.cloudSource || session.source === "cloud") return false;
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
        view.active = true;
        view.thread = () => `${sessionTitle(session)}\n${session.threadId}\n${session.cwd}`;
        view.unavailable = false;
        selectLocalProject(session);
        dialog.showModal();
        ports.updateFilterLock();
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
        if (!ports.saving() && view.options.some(({ id }) => id === value)) view.project = value;
    }

    async function submit() {
        const selected = selectedSession;
        const projectId = view.project;
        if (!selected || !dialog.open || ports.busy() || projectId === null) return;
        const revision = selected.projectAssignmentRevision;
        if (!revision) return;
        if (!projectsFor(selected).some((item) => item.id === projectId)) {
            view.unavailable = true;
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

    function acceptAssignment(selected: BoardSession, projectId: string) {
        const current = ports.snapshot().sessions.find((row) => matchesSession(selected, row));
        if (!current) return;
        retry.delete(selected.id);
        if (current.projectAssignmentRevision === selected.projectAssignmentRevision)
            ports.accept({
                ...current,
                projectId,
                projectIssue: null,
                projectAssignmentRevision: undefined,
            });
        ports.announce(() => targetText("assigned"));
    }

    function reportAssignment(selected: BoardSession, projectId: string, cause: unknown) {
        const current = ports.snapshot().sessions.find((row) => matchesSession(selected, row));
        if (!current) return;
        if (current.projectId === projectId) acceptAssignment(selected, projectId);
        else {
            retry.set(selected.id, projectId);
            ports.announce(diagnosticText(cause), true);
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
        const selected = selectedSession;
        if (!dialog.open || !selected) return;
        const current = ports.snapshot().sessions.find((row) => matchesSession(selected, row));
        if (!current || current.projectAssignmentRevision !== selected.projectAssignmentRevision) {
            dialog.close();
            return;
        }
        view.options = localOptions(current);
    }

    function guardCancel(event: Event) {
        if (ports.saving()) event.preventDefault();
    }

    function closed() {
        if (dialog.open) return;
        selectedSession = undefined;
        view.active = false;
        view.thread = () => "";
        view.unavailable = false;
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
