import { nextTick, shallowReactive } from "vue";
import type { BoardCatalog, CatalogProject, HostOption } from "../../browse/scope";
import type { BoardSnapshot } from "../../controller";

interface TargetPorts {
    snapshot(): BoardSnapshot;
    scope(): { host: string; project: string; search: boolean };
    catalog: BoardCatalog;
    locked(): boolean;
    saving(): boolean;
    canCreateProject(project?: CatalogProject): boolean;
    create(project: string | null): Promise<void>;
    todo: {
        create(projectId: string | null, hostId: string, origin: HTMLElement): void;
        canCreateProject(project: CatalogProject): boolean;
        hostConnected(host: string): boolean;
    };
    updateFilterLock(): void;
    dialogClosed(): void;
    announce(message: string, error?: boolean): void;
}

const removedHost = "这台主机已移除，不能在这里新建会话。";
const hostId = (value: string) => (value === "local" ? value : value.slice("host:".length));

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
    ports: TargetPorts,
) {
    const { hostOptions, hostProjects, hostName, projectLabel } = ports.catalog;
    const view = shallowReactive({
        todo: false,
        available: false,
        hint: "使用客户端中已登记的项目。不会发送输入。",
    });
    let todoOrigin: HTMLElement | undefined;
    let opening = false;

    function canCreateProject(project: CatalogProject) {
        return todoOrigin ? ports.todo.canCreateProject(project) : ports.canCreateProject(project);
    }

    function optionsForHost() {
        const projects = hostProjects(host.value);
        const options = projects
            .filter(canCreateProject)
            .map((item) => new Option(projectLabel(item), item.id));
        if (host.value === "local")
            options.unshift(new Option(todoOrigin ? "默认工作区" : "本机新会话输入页", ""));
        project.replaceChildren(...options);
        project.required = host.value !== "local";
        view.available = options.length > 0;
        view.hint = pickerHint(projects, view.available, view.todo);
    }

    function openSelectedProject(value: string, origin?: HTMLElement) {
        const project = hostProjects(ports.scope().host).find(
            (candidate) => `project:${candidate.id}` === value,
        );
        if (!project) ports.announce("项目暂不可用，请刷新后重新选择。", true);
        else if (origin) {
            if (ports.todo.canCreateProject(project))
                ports.todo.create(project.id, project.hostId ?? "local", origin);
            else ports.announce("项目暂不支持新建 TODO，请核对目标主机。", true);
        } else void ports.create(project.id);
    }

    async function showPicker(hosts: HostOption[], origin?: HTMLElement) {
        if (!hosts.length) {
            ports.announce(origin ? "没有可用的 TODO 执行主机。" : removedHost, true);
            return;
        }
        host.replaceChildren(...hosts.map((item) => new Option(hostName(item), item.value)));
        host.disabled = ports.scope().host !== "all";
        todoOrigin = origin;
        view.todo = Boolean(origin);
        optionsForHost();
        opening = true;
        await nextTick();
        opening = false;
        if (!dialog.isConnected || ports.locked()) return;
        dialog.showModal();
        ports.updateFilterLock();
    }

    function open(origin?: HTMLElement) {
        const { announce, create } = ports;
        if (opening || ports.saving() || ports.locked()) return;
        const scope = ports.scope();
        if (scope.host.startsWith("host:") && !registered(scope.host)) {
            announce(removedHost, true);
            return;
        }
        if (!scope.search && scope.project.startsWith("project:")) {
            openSelectedProject(scope.project, origin);
            return;
        }
        if (scope.host === "local") {
            if (origin) ports.todo.create(null, "local", origin);
            else void create(null);
            return;
        }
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
        const { announce, create } = ports;
        if (!dialog.open || !view.available || !project.reportValidity()) return;
        const selected = project.value;
        if (!selected && host.value !== "local") return;
        if (
            selected &&
            !hostProjects(host.value).some(
                (item) => item.id === selected && (!todoOrigin || canCreateProject(item)),
            )
        ) {
            announce("项目暂不可用，请刷新后重新选择。", true);
            return;
        }
        const origin = todoOrigin;
        todoOrigin = undefined;
        dialog.close();
        if (origin) ports.todo.create(selected || null, hostId(host.value), origin);
        else void create(selected || null);
    }

    function closed() {
        if (!dialog.open) todoOrigin = undefined;
        ports.dialogClosed();
    }

    return { view, open, optionsForHost, submit, closed };
}
