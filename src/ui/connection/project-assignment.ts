import { nextTick, shallowReactive } from "vue";
import { errorText } from "../../error-text.js";
import type { CatalogProject } from "../browse/scope";
import type { BoardDialogPorts, BoardWritePorts } from "../controller";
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
}

export function createProjectAssignment(
    dialog: HTMLDialogElement,
    project: HTMLSelectElement,
    ports: AssignmentPorts,
) {
    const view = shallowReactive({ thread: "", error: "" });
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
        view.thread = `${session.title}\n${session.threadId}\n${session.cwd}`;
        project.replaceChildren(
            ...projectsFor(session).map((item) => new Option(ports.projectLabel(item), item.id)),
        );
        const previous = retry.get(session.id);
        if (previous && projectsFor(session).some(({ id }) => id === previous))
            project.value = previous;
        view.error = "";
        dialog.showModal();
        ports.updateFilterLock();
    }

    async function submit() {
        const selected = selectedSession;
        if (!selected || !dialog.open || ports.busy()) return;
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
        ports.dialogClosed();
    }

    return { canAssign, open, submit, closed, guardCancel, view, saving: ports.saving };
}
