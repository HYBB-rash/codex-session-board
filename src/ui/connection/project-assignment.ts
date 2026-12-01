import { shallowReactive } from "vue";
import type { CatalogProject } from "../browse/scope";
import type { BoardSession } from "../session";

interface AssignmentPorts {
    projects(): CatalogProject[];
    projectLabel(project: CatalogProject): string;
    locked(): boolean;
    saving(): boolean;
    busy(): boolean;
    setSaving(value: boolean): void;
    updateFilterLock(): void;
    dialogClosed(): void;
    invalidateSnapshot(): void;
    request(
        path: "/api/project/assign",
        body: { id: string; projectId: string; confirmed: true },
    ): Promise<unknown>;
    announce(message: string): void;
    load(): Promise<void>;
}

export function createProjectAssignment(
    dialog: HTMLDialogElement,
    project: HTMLSelectElement,
    ports: AssignmentPorts,
) {
    const view = shallowReactive({ thread: "", error: "" });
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
        dialog.setAttribute("closedby", "none");
        ports.setSaving(true);
        ports.updateFilterLock();
        ports.invalidateSnapshot();
        try {
            await ports.request("/api/project/assign", {
                id: selected.id,
                projectId: project.value,
                confirmed: true,
            });
            dialog.close();
            ports.announce("已读回项目归属。可刷新目录查看归类结果。");
        } catch (cause) {
            view.error = cause instanceof Error ? cause.message : String(cause);
        } finally {
            ports.setSaving(false);
            dialog.removeAttribute("closedby");
            ports.updateFilterLock();
            await ports.load();
        }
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
