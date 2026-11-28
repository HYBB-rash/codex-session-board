import type { CatalogProject, HostOption } from "../../browse/scope";
import type { BoardSnapshot } from "../../controller";

interface TargetElements {
    button: HTMLButtonElement;
    dialog: HTMLDialogElement;
    form: HTMLFormElement;
    title: HTMLElement;
    projectLabel: HTMLElement;
    host: HTMLSelectElement;
    project: HTMLSelectElement;
    submit: HTMLButtonElement;
    hint: HTMLElement;
    cancel: HTMLButtonElement;
}

interface TargetPorts {
    snapshot(): BoardSnapshot;
    scope(): { host: string; project: string; search: boolean };
    hostOptions(): HostOption[];
    hostProjects(host?: string): CatalogProject[];
    hostName(host: HostOption): string;
    projectLabel(project: CatalogProject): string;
    locked(): boolean;
    saving(): boolean;
    creating(): boolean;
    canCreateProject(project?: CatalogProject): boolean;
    create(project: string | null): Promise<void>;
    todo: {
        create(projectId: string | null, hostId: string, origin: HTMLElement): void;
        canCreateProject(project: CatalogProject): boolean;
        hostConnected(host: string): boolean;
    };
    updateFilterLock(): void;
    announce(message: string, error?: boolean): void;
    load(): Promise<void>;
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

export function mountBoardNewTarget(elements: TargetElements, ports: TargetPorts) {
    let todoOrigin: HTMLElement | undefined;

    function canCreateProject(project: CatalogProject) {
        return todoOrigin ? ports.todo.canCreateProject(project) : ports.canCreateProject(project);
    }

    function optionsForHost() {
        const { host, project, submit, hint } = elements;
        const { hostProjects, projectLabel } = ports;
        const projects = hostProjects(host.value);
        const options = projects
            .filter(canCreateProject)
            .map((item) => new Option(projectLabel(item), item.id));
        if (host.value === "local")
            options.unshift(new Option(todoOrigin ? "默认工作区" : "本机新会话输入页", ""));
        project.replaceChildren(...options);
        project.required = host.value !== "local";
        submit.disabled = !options.length;
        hint.textContent = pickerHint(projects, options.length > 0, Boolean(todoOrigin));
    }

    function openSelectedProject(value: string, origin?: HTMLElement) {
        const project = ports
            .hostProjects()
            .find((candidate) => `project:${candidate.id}` === value);
        if (!project) ports.announce("项目暂不可用，请刷新后重新选择。", true);
        else if (origin) {
            if (ports.todo.canCreateProject(project))
                ports.todo.create(project.id, project.hostId ?? "local", origin);
            else ports.announce("项目暂不支持新建 TODO，请核对目标主机。", true);
        } else void ports.create(project.id);
    }

    function showPicker(hosts: HostOption[], origin?: HTMLElement) {
        const { dialog, host, title, projectLabel, submit } = elements;
        const scope = ports.scope();
        host.replaceChildren(...hosts.map((item) => new Option(ports.hostName(item), item.value)));
        host.disabled = scope.host !== "all";
        if (!host.options.length) {
            ports.announce(origin ? "没有可用的 TODO 执行主机。" : removedHost, true);
            return;
        }
        todoOrigin = origin;
        title.textContent = origin ? "选择 TODO 的执行位置" : "选择新会话的位置";
        projectLabel.textContent = origin ? "项目" : "在这个项目中打开新会话";
        submit.textContent = origin ? "打开 TODO" : "打开新会话";
        optionsForHost();
        dialog.showModal();
        ports.updateFilterLock();
    }

    function open(origin?: HTMLElement) {
        const { announce, create } = ports;
        if (ports.saving() || ports.locked()) return;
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
        showPicker(availableHosts(scope.host, Boolean(origin)), origin);
    }

    function registered(value: string) {
        const registry = ports.snapshot().health.remoteRegistry ?? [];
        return registry.some((item) => `host:${item.hostId}` === value);
    }

    function availableHosts(host: string, todo: boolean) {
        return ports
            .hostOptions()
            .filter(
                (item) =>
                    (item.value === "local" || registered(item.value)) &&
                    (host === "all" || item.value === host) &&
                    (!todo || ports.todo.hostConnected(hostId(item.value))),
            );
    }

    function submit(event: SubmitEvent) {
        const { dialog, project, submit, host } = elements;
        const { announce, create, hostProjects } = ports;
        event.preventDefault();
        if (!dialog.open || submit.disabled || !project.reportValidity()) return;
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

    function update() {
        const { button } = elements;
        button.disabled = ports.creating() || ports.saving();
        button.title = "打开新建会话页，不发送输入";
    }

    const { button, dialog, form, host, cancel } = elements;
    button.onclick = () => open();
    host.onchange = optionsForHost;
    dialog.addEventListener("close", () => {
        if (!dialog.open) todoOrigin = undefined;
        ports.updateFilterLock();
        void ports.load();
    });
    cancel.onclick = () => dialog.close();
    form.onsubmit = submit;

    return {
        get openDialog() {
            return elements.dialog.open;
        },
        openTodo: (origin: HTMLElement) => open(origin),
        update,
    };
}
