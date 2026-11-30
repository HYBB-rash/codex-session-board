/// <reference lib="dom" />

import type {
    NativeProjectRegistry,
    NativeProjectRegistryRequest,
    NativeProjectValue,
} from "../project-management-types.js";
import type { TodoComposerBinding, TodoSettings } from "../todo/types.js";
import type { SideChatLinks, ThreadId } from "./connection.js";

export interface SectionMove {
    kind: "move";
    accountId: string;
    userId: string;
    hostId: string;
    threadId: string;
    from: string | null;
    to: string;
}

export type DesktopCommand =
    | { kind: "context" }
    | { kind: "todo-native-status" }
    | { kind: "todo-native-close"; id: string }
    | SectionMove
    | (DesktopAccount &
          (
              | { kind: "open"; hostId: string; threadId: string; besideBoard?: boolean }
              | { kind: "new"; hostId: string; projectId: string | null; roots: string[] }
              | {
                    kind: "todo-native-open";
                    hostId: string;
                    projectId: string | null;
                    roots: string[];
                    binding: TodoComposerBinding;
                }
              | {
                    kind: "todo-worktree";
                    hostId: string;
                    cwd: string;
                    worktreesRoot: string;
                    options: NonNullable<TodoSettings["worktree"]>;
                }
              | { kind: "draft"; draftId: string }
              | { kind: "data-home"; hostId: string }
              | NativeProjectRegistryRequest
              | { kind: "side-chat-links"; hostId: string }
              | { kind: "settings" }
          ));

export type DesktopRequest =
    | DesktopCommand
    | { kind: "local-project-root"; cwd: string; roots: string[] };

interface DesktopAccount {
    accountId: string;
    userId: string;
}

function todoNative() {
    const hook = Reflect.get(window, "__codexEnhancerTodoNative") as
        | {
              version?: number;
              arm?: (binding: TodoComposerBinding & DesktopAccount) => void;
              disarm?: (id: string) => void;
              ready?: (id: string) => boolean;
              failure?: (id: string) => string | null;
          }
        | undefined;
    return hook?.version === 1 &&
        typeof hook.arm === "function" &&
        typeof hook.disarm === "function" &&
        typeof hook.ready === "function" &&
        typeof hook.failure === "function"
        ? { arm: hook.arm, disarm: hook.disarm, ready: hook.ready, failure: hook.failure }
        : undefined;
}

interface DesktopSection {
    id: string;
    name: string;
    hostSectionIds?: Record<string, string>;
    itemKeys: string[];
}

interface DesktopScope {
    get<T>(atom: DesktopAtom<T>, key?: string): T;
    watch?(observer: (reader: Pick<DesktopScope, "get">) => void): () => void;
    set: unknown;
    scope?: { __scopeBrand?: string };
}

interface DesktopAtom<T> {
    readonly value: T;
}

interface Fiber {
    return?: Fiber;
    type?: unknown;
    memoizedState?: Hook;
    memoizedProps?: { value?: { router?: DesktopRouter } };
}

interface DesktopRouter {
    navigate(path: string, options?: { state?: object }): Promise<unknown>;
}

type LocalProjects = Record<string, { rootPaths: string[] }>;

interface WorkspaceModule {
    Gv?: DesktopAtom<LocalProjects>;
    Gt?: DesktopAtom<{ type: string; projectId: string } | null>;
    n8?: DesktopAtom<{ id: string; hostId: string; remotePath: string }[]>;
}

interface NativeLocalProject {
    name: string;
    rootPaths: string[];
}

interface NativeRemoteProject {
    id: string;
    hostId: string;
    label: string;
    remotePath: string;
}

interface NativeProjectServices {
    projectCatalog?: {
        readLocalProjects?(): Promise<Record<string, NativeLocalProject> | undefined>;
        readRemoteProjects?(): Promise<NativeRemoteProject[] | undefined>;
    };
    projects?: {
        createLocal?(input: {
            name: string;
            sources: string[];
            appearance: null;
            initializeDefaultWorkspaceGitRepository: false;
            setActive: false;
        }): Promise<{ projectId: string; rootPaths: string[] } | null>;
        createRemote?(
            input: Omit<NativeRemoteProject, "id"> & {
                appearance: null;
            },
        ): Promise<NativeRemoteProject | null>;
        renameLocal?(input: { projectId: string; name: string }): Promise<void>;
        renameRemote?(input: { projectId: string; name: string }): Promise<void>;
        editLocal?(input: { projectId: string; name: string; sources: string[] }): Promise<boolean>;
        editRemote?(input: { project: NativeRemoteProject }): Promise<void>;
        removeLocal?(id: string): Promise<unknown>;
        removeRemote?(id: string): Promise<void>;
    };
}

interface DraftModule {
    RH?: DesktopAtom<string>;
    Tl?: DesktopAtom<string | null>;
}

interface ObservedDraft {
    id: string;
    scope: DesktopScope;
    result: Promise<string | null>;
    cancel(): void;
}

interface ComposerModule {
    startNewConversation?(
        scope: DesktopScope,
        options: {
            activeProject: { projectId: string; projectKind: "local" | "remote" } | null;
            codexAppMode: "codex";
            freshDraft: true;
            prefillComposerMode: "local";
            prefillRemoteExecutionHostId?: string;
            codexEnhancerTodoId?: string;
        },
    ): unknown;
}

interface HostMessageModule {
    O1?: {
        dispatchHostMessage(message: {
            type: "remote-workspace-root-requested";
            mode: "add";
            hostId: string;
            host: string;
            initialPath: string;
            setActive: true;
        }): void;
    };
}

interface Hook {
    next?: Hook;
    memoizedState?: { current?: DesktopScope };
}

interface DesktopModules {
    (key: string): Record<string, unknown>;
    m: Record<string, { toString(): string }>;
}

interface AuthModule {
    chatGptAuthenticatedAccountId$?: DesktopAtom<string | null>;
    chatGptAuthenticatedUserId$?: DesktopAtom<string | null>;
}

interface SidebarModule {
    QV?: DesktopAtom<DesktopSection[]>;
    f2?(
        scope: DesktopScope,
        sectionId: string,
        itemKey: string,
        beforeItem: null,
        options: { threadHostId: string },
    ): unknown;
}

interface RemoteConnectionsModule {
    u8?: DesktopAtom<{ hostId: string; displayName?: string }[] | undefined>;
}

interface SideChatRelationModule {
    O_?: DesktopAtom<unknown>;
}

interface ConversationHostModule {
    sb?: DesktopAtom<unknown>;
}

function shellFibers(): Fiber | undefined {
    const shell = document.querySelector("[data-app-shell-workspace]");
    const key = shell && Object.keys(shell).find((name) => name.startsWith("__reactFiber$"));
    return shell && key ? (Reflect.get(shell, key) as Fiber | undefined) : undefined;
}

function appScope(): DesktopScope {
    for (let current = shellFibers(); current; current = current.return) {
        if (typeof current.type !== "function") continue;
        for (let hook = current.memoizedState; hook; hook = hook.next) {
            const scope = hook.memoizedState?.current;
            if (
                scope?.scope?.__scopeBrand === "AppScope" &&
                typeof scope.get === "function" &&
                typeof scope.set === "function"
            )
                return scope;
        }
    }
    throw new Error("Codex desktop application context is unavailable");
}

function desktopRouter(): DesktopRouter {
    for (let current = shellFibers(); current; current = current.return) {
        const router = current.memoizedProps?.value?.router;
        if (typeof router?.navigate === "function") return router;
    }
    throw new Error("Codex navigation is unavailable");
}

export function resolveLocalProjectId(projects: LocalProjects, projectId: string, roots: string[]) {
    const canonical = projects[projectId]?.rootPaths[0];
    if (canonical && roots.includes(canonical)) return projectId;
    if (roots.length === 0) return undefined;
    const matches = Object.entries(projects).filter(
        ([, { rootPaths }]) =>
            rootPaths.length === roots.length &&
            rootPaths.every((root, index) => root === roots[index]),
    );
    if (matches.length > 1)
        throw new Error("Codex 中有多个本机项目使用相同目录，无法确定要打开的项目");
    return matches[0]?.[0];
}

function workspaceModule(modules: DesktopModules): WorkspaceModule {
    return exported(modules, [
        "THREAD_PROJECT_ASSIGNMENTS",
        "LOCAL_PROJECTS",
        "REMOTE_PROJECTS",
        "n8:()=>",
    ]);
}

function nativeProjectServices(modules: DesktopModules): NativeProjectServices {
    const services: { appServices?: NativeProjectServices } = exported(
        modules,
        ["appServices:()=>", "setAppServices:function", "setAppHost:function"],
        false,
    );
    if (!services.appServices?.projectCatalog)
        throw new Error("当前 Codex 版本的原生项目目录不可用");
    return services.appServices;
}

async function readNativeProjectRegistry(
    services: NativeProjectServices,
    hostId: string,
): Promise<NativeProjectRegistry> {
    const { projectCatalog, projects } = services;
    if (hostId === "local" && typeof projectCatalog?.readLocalProjects === "function") {
        const entries = Object.entries((await projectCatalog.readLocalProjects()) ?? {})
            .filter(([id]) => !id.startsWith("g-p-"))
            .map(([id, project]) => ({ id, hostId, name: project.name, roots: project.rootPaths }));
        return {
            entries,
            canCreate: typeof projects?.createLocal === "function",
            canEdit:
                typeof projects?.editLocal === "function" &&
                typeof projects.renameLocal === "function",
            canRemove: typeof projects?.removeLocal === "function",
        };
    }
    if (hostId !== "local" && typeof projectCatalog?.readRemoteProjects === "function") {
        const entries = ((await projectCatalog.readRemoteProjects()) ?? [])
            .filter((project) => project.hostId === hostId)
            .map(({ id, label, remotePath }) => ({ id, hostId, name: label, roots: [remotePath] }));
        return {
            entries,
            canCreate: typeof projects?.createRemote === "function",
            canEdit:
                typeof projects?.editRemote === "function" &&
                typeof projects.renameRemote === "function",
            canRemove: typeof projects?.removeRemote === "function",
        };
    }
    throw new Error("当前 Codex 版本无法读取此主机的原生项目目录");
}

function authenticateProjectRegistry(
    command: DesktopAccount,
    scope: DesktopScope,
    modules: DesktopModules,
) {
    const current = appScope();
    const account = desktopAccount(modules, current);
    if (
        current !== scope ||
        account.accountId !== command.accountId ||
        account.userId !== command.userId
    )
        throw new Error("Codex account retired");
}

function sameProjectRoots(left: readonly string[], right: readonly string[]) {
    return left.length === right.length && left.every((root, index) => root === right[index]);
}

function remoteProjectTarget(project: NativeProjectValue): NativeRemoteProject {
    const remotePath = project.roots[0];
    if (!remotePath || project.roots.length !== 1)
        throw new Error("Codex 原生远程目录只接受一个工作目录");
    return { id: project.id, label: project.name, hostId: project.hostId, remotePath };
}

async function createRegistryProject(
    command: Extract<NativeProjectRegistryRequest, { action: "create" }>,
    projects: NonNullable<NativeProjectServices["projects"]>,
): Promise<NativeProjectValue | null> {
    const { hostId, name, roots } = command;
    if (hostId === "local" && projects.createLocal) {
        const result = await projects.createLocal({
            name,
            sources: roots,
            appearance: null,
            initializeDefaultWorkspaceGitRepository: false,
            setActive: false,
        });
        return result ? { id: result.projectId, hostId, name, roots: result.rootPaths } : null;
    }
    if (hostId !== "local" && projects.createRemote) {
        const { id: _id, ...target } = remoteProjectTarget({ id: "", hostId, name, roots });
        const result = await projects.createRemote({ ...target, appearance: null });
        return result
            ? { id: result.id, hostId, name: result.label, roots: [result.remotePath] }
            : null;
    }
    throw new Error("当前 Codex 版本无法新建此主机的原生项目");
}

async function updateRegistryProject(
    current: NativeProjectValue,
    desired: Pick<NativeProjectValue, "name" | "roots">,
    projects: NonNullable<NativeProjectServices["projects"]>,
) {
    const { id, hostId } = current;
    const { name, roots } = desired;
    const rootsChanged = !sameProjectRoots(current.roots, roots);
    if (hostId === "local" && projects.renameLocal && projects.editLocal) {
        if (rootsChanged) return projects.editLocal({ projectId: id, name, sources: roots });
        if (name !== current.name) await projects.renameLocal({ projectId: id, name });
    } else if (hostId !== "local" && projects.renameRemote && projects.editRemote) {
        if (rootsChanged)
            await projects.editRemote({
                project: remoteProjectTarget({ id, hostId, name, roots }),
            });
        else if (name !== current.name) await projects.renameRemote({ projectId: id, name });
    } else {
        throw new Error("当前 Codex 版本无法编辑此主机的原生项目");
    }
    return true;
}

async function removeRegistryProject(
    { id, hostId }: NativeProjectValue,
    projects: NonNullable<NativeProjectServices["projects"]>,
) {
    if (hostId === "local" && projects.removeLocal) await projects.removeLocal(id);
    else if (hostId !== "local" && projects.removeRemote) await projects.removeRemote(id);
    else throw new Error("当前 Codex 版本无法移除此主机的原生项目");
    return null;
}

async function nativeProjectRegistry(
    command: NativeProjectRegistryRequest & DesktopAccount,
    modules: DesktopModules,
    scope: DesktopScope,
): Promise<NativeProjectRegistry | NativeProjectValue | null> {
    const services = nativeProjectServices(modules);
    const registry = await readNativeProjectRegistry(services, command.hostId);
    authenticateProjectRegistry(command, scope, modules);
    const projects = services.projects;
    if (command.action === "list") return registry;
    if (!projects) throw new Error("当前 Codex 版本的原生项目写入不可用");
    if (command.action === "create") {
        const created = await createRegistryProject(command, projects);
        authenticateProjectRegistry(command, scope, modules);
        return created;
    }
    const current = registry.entries.find(({ id }) => id === command.projectId);
    if (
        !current ||
        current.name !== command.expected.name ||
        !sameProjectRoots(current.roots, command.expected.roots)
    )
        throw new Error("Codex 原生项目已变更，请重新核对");
    if (command.action === "remove") {
        await removeRegistryProject(current, projects);
        authenticateProjectRegistry(command, scope, modules);
        return null;
    }
    if (!(await updateRegistryProject(current, command, projects))) return null;
    const readback = await readNativeProjectRegistry(services, command.hostId);
    authenticateProjectRegistry(command, scope, modules);
    const updated = readback.entries.find(({ id }) => id === current.id);
    return updated?.name === command.name && sameProjectRoots(updated.roots, command.roots)
        ? updated
        : null;
}

function composerProject(
    command: Pick<Extract<DesktopCommand, { kind: "new" }>, "hostId" | "projectId" | "roots">,
    workspace: WorkspaceModule,
    scope: DesktopScope,
) {
    if (command.projectId === null && command.hostId === "local") return null;
    const { hostId, projectId, roots } = command;
    if (hostId === "local" && workspace.Gv && projectId !== null) {
        const nativeId = resolveLocalProjectId(scope.get(workspace.Gv), projectId, roots);
        if (nativeId) return { projectId: nativeId, projectKind: "local" as const };
    }
    if (hostId !== "local" && workspace.n8) {
        const projects = scope
            .get(workspace.n8)
            .filter((entry) => entry.hostId === hostId && roots.includes(entry.remotePath));
        const project =
            projects.find(({ id }) => id === projectId) ??
            (projects.length === 1 ? projects[0] : undefined);
        if (project) return { projectId: project.id, projectKind: "remote" as const };
    }
    return undefined;
}

function registerRemoteProject(
    command: Extract<DesktopCommand, { kind: "new" }>,
    modules: DesktopModules,
): string {
    const initialPath = command.roots[0];
    if (command.hostId === "local" || command.roots.length !== 1 || !initialPath)
        throw new Error("Codex 尚未登记此项目，请在原生项目设置中核对目录");
    const host: HostMessageModule = exported(modules, [
        "dispatchHostMessage(e){",
        "deliverOrBufferMessage",
        "mcp-request-delivery",
    ]);
    if (!host.O1) throw new Error("Codex 原生项目登记入口不可用");
    host.O1.dispatchHostMessage({
        type: "remote-workspace-root-requested",
        mode: "add",
        hostId: command.hostId,
        host: command.hostId,
        initialPath,
        setActive: true,
    });
    return "registration";
}

async function observeDraft(
    scope: DesktopScope,
    drafts: DraftModule,
    selection: WorkspaceModule["Gt"],
    projectId: string,
    previous: string | undefined,
) {
    const { RH, Tl } = drafts;
    if (!scope.watch || !RH || !Tl || !selection) return;
    let id: string;
    for (let attempt = 0; ; attempt++) {
        id = scope.get(RH, "new-conversation");
        const selected = scope.get(selection);
        if (
            id.startsWith("client-new-thread:") &&
            id !== previous &&
            selected?.type === "local" &&
            selected.projectId === projectId
        )
            break;
        if (attempt === 10) return;
        await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
    }

    const key = Symbol.for("codex-enhancer.local-project-draft");
    (Reflect.get(window, key) as ObservedDraft | undefined)?.cancel();
    let stop: (() => void) | undefined;
    let complete: (threadId: string | null) => void = () => {};
    const result = new Promise<string | null>((resolve) => {
        complete = resolve;
    });
    const finish = (threadId: string | null) => {
        complete(threadId);
        queueMicrotask(() => stop?.());
    };
    const cancel = () => finish(null);
    const draft: ObservedDraft = { id, scope, result, cancel };
    Reflect.set(window, key, draft);
    stop = scope.watch(({ get }) => {
        const active = get(selection);
        if (active?.type !== "local" || active.projectId !== projectId) return cancel();
        const threadId = get(Tl, id);
        if (threadId) return finish(threadId);
        if (get(RH, "new-conversation") !== id) cancel();
    });
    return { draftId: id };
}

async function openComposer(
    command: Extract<DesktopCommand, { kind: "new" | "todo-native-open" }>,
    modules: DesktopModules,
    scope: DesktopScope,
) {
    const workspace =
        command.projectId === null && command.hostId === "local" ? {} : workspaceModule(modules);
    const activeProject = composerProject(command, workspace, scope);
    if (activeProject === undefined) {
        if (command.kind === "new") return registerRemoteProject(command, modules);
        throw new Error("Codex 尚未登记此 TODO 项目");
    }
    const composer: ComposerModule = exported(modules, [
        "startNewConversation:",
        "defaultCloudEnvironment",
        "default_new_chats_to_work",
    ]);
    const start = composer.startNewConversation;
    if (!start) throw new Error("当前 Codex 版本未提供原生输入页入口");
    const options = {
        activeProject,
        codexAppMode: "codex" as const,
        freshDraft: true as const,
        prefillComposerMode: "local" as const,
        ...(command.hostId === "local" ? {} : { prefillRemoteExecutionHostId: command.hostId }),
    };
    if (command.kind === "todo-native-open")
        return openTodoComposer(
            {
                ...command,
                binding: {
                    ...command.binding,
                    projectId: activeProject?.projectId ?? null,
                },
            },
            () => start(scope, { ...options, codexEnhancerTodoId: command.binding.id }),
        );
    const drafts: DraftModule =
        activeProject?.projectKind === "local"
            ? exported(
                  modules,
                  ["draft-thread-identities-v1", "getThreadScopeRouteId:", "Tl:()=>"],
                  false,
              )
            : {};
    const previous = drafts.RH && scope.get(drafts.RH, "new-conversation");
    await start(scope, options);
    if (activeProject?.projectKind === "local") {
        return (
            (await observeDraft(scope, drafts, workspace.Gt, activeProject.projectId, previous)) ??
            "composer"
        );
    }
    return "composer";
}

async function openTodoComposer(
    command: Extract<DesktopCommand, { kind: "todo-native-open" }>,
    start: () => unknown,
) {
    const native = todoNative();
    if (!native) throw new Error("此 Codex 版本暂不支持 TODO");
    const { binding, accountId, userId } = command;
    native.arm({ ...binding, accountId, userId });
    try {
        await start();
        for (let attempt = 0; attempt < 120; attempt++) {
            if (native.ready(binding.id) || native.failure(binding.id)) return "composer";
            await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
        }
        throw new Error("TODO 原生输入栏未就绪，请重试");
    } catch (error) {
        native.disarm(binding.id);
        throw error;
    }
}

async function todoWorktree(
    command: Extract<DesktopCommand, { kind: "todo-worktree" }>,
    modules: DesktopModules,
    scope: DesktopScope,
) {
    if (!todoNative()) throw new Error("此 Codex 版本暂不支持 TODO");
    const home = (await executionDataHome(modules, command.hostId)).replace(/\/+$/, "");
    const leaf = command.worktreesRoot.slice(`${home}/worktrees/`.length);
    if (!command.worktreesRoot.startsWith(`${home}/worktrees/`) || !/^todo-[\da-f-]+$/.test(leaf))
        throw new Error("Codex 工作树目录不一致");
    const host = modules("ndjw") as { fm?: DesktopAtom<{ id: string }> };
    const worker = modules("iQgv") as {
        V?: (name: string) => { request(value: object): Promise<unknown> };
    };
    if (!host.fm || !worker.V) throw new Error("Codex 原生工作树入口不可用");
    const hostConfig = scope.get(host.fm, command.hostId);
    if (hostConfig?.id !== command.hostId) throw new Error("Codex 工作树主机不一致");
    return worker.V("git").request({
        method: "create-worktree",
        params: {
            cwd: command.cwd,
            hostConfig,
            name: "checkout",
            startingState: command.options.startingState,
            useExactStartingRef: command.options.startingState.type === "branch",
            localEnvironmentConfigPath: command.options.environmentConfigPath,
            allowSetupFailure: false,
            worktreesRoot: command.worktreesRoot,
            streamId: crypto.randomUUID(),
            setUpSyncedBranch: false,
        },
    });
}

async function navigate(
    command: Extract<DesktopCommand, { kind: "open" | "new" | "settings" }>,
    modules: DesktopModules,
    scope: DesktopScope,
) {
    if (command.kind === "settings") {
        await desktopRouter().navigate("/remote-connections");
        return null;
    }
    if (command.kind === "open") {
        if (!command.besideBoard) {
            const row = [
                ...document.querySelectorAll<HTMLElement>("[data-app-action-sidebar-thread-row]"),
            ].find(
                (candidate) =>
                    candidate.getAttribute("data-app-action-sidebar-thread-host-id") ===
                        command.hostId &&
                    candidate.getAttribute("data-app-action-sidebar-thread-id") ===
                        `local:${command.threadId}`,
            );
            if (row) {
                row.click();
                return null;
            }
        }
        const query = new URLSearchParams({ hostId: command.hostId });
        await desktopRouter().navigate(`/local/${encodeURIComponent(command.threadId)}?${query}`);
        return null;
    }
    return openComposer(command, modules, scope);
}

async function loadedModules(): Promise<DesktopModules> {
    const scripts = document.querySelectorAll<HTMLScriptElement>("script[type=module][src]");
    for (const script of scripts) {
        const url = new URL(script.src);
        if (url.origin !== location.origin || !url.pathname.startsWith("/assets/")) continue;
        const module = (await import(url.href)) as { __webpack_require__?: DesktopModules };
        if (module.__webpack_require__?.m) return module.__webpack_require__;
    }
    throw new Error("Codex desktop module loader is unavailable");
}

function exported(
    modules: DesktopModules,
    markers: string[],
    required = true,
): Record<string, unknown> {
    const keys = Object.keys(modules.m).filter((key) => {
        const source = modules.m[key]?.toString() ?? "";
        return markers.every((marker) => source.includes(marker));
    });
    if (keys.length !== 1 || keys[0] === undefined) {
        if (!required) return {};
        throw new Error("This desktop build does not expose the required sidebar operation");
    }
    return modules(keys[0]);
}

function remoteHostNames(modules: DesktopModules, scope: DesktopScope): Record<string, string> {
    const connections: RemoteConnectionsModule = exported(
        modules,
        ["remoteSshConnections:", "remoteWslConnections:", "oneToOnePairingInAppEnabled:", "u8:"],
        false,
    );
    return Object.fromEntries(
        (connections.u8 ? (scope.get(connections.u8) ?? []) : []).flatMap(
            ({ hostId, displayName }) => {
                const name = displayName?.trim();
                return name ? [[hostId, name]] : [];
            },
        ),
    );
}

function desktopAccount(modules: DesktopModules, scope: DesktopScope) {
    const auth: AuthModule = exported(modules, [
        "chatGptAuthenticatedAccountId$:()=>",
        "chatGptAuthenticatedUserId$:()=>",
    ]);
    const account = auth.chatGptAuthenticatedAccountId$;
    const user = auth.chatGptAuthenticatedUserId$;
    if (!account || !user) throw new Error("Codex account capabilities are unavailable");
    const accountId = scope.get(account);
    const userId = scope.get(user);
    if (!accountId || !userId) throw new Error("Codex sign-in is required");
    return { accountId, userId };
}

function sidebarContext(modules: DesktopModules, scope: DesktopScope) {
    const sidebar: SidebarModule = exported(
        modules,
        ["sidebar-accountless-section-order-v1", "threadHostId", "wasPinned"],
        false,
    );
    const current = sidebar.QV && scope.get(sidebar.QV);
    return { sections: Array.isArray(current) ? current : [], move: sidebar.f2 };
}

export function isThreadId(value: unknown): value is ThreadId {
    return (
        typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
    );
}

export function sideChatLinks(
    modules: DesktopModules,
    scope: DesktopScope,
    hostId: string,
): SideChatLinks {
    const relation: SideChatRelationModule = exported(
        modules,
        ["Bs:", "O_:", "w1:", "new Map"],
        false,
    );
    const host: ConversationHostModule = exported(
        modules,
        ["lG:", "qX:", "sb:", "managerHostId??null", '??"local"'],
        false,
    );
    if (!relation.O_ || !host.sb)
        return { kind: "unavailable", reason: "当前 Codex 版本未提供侧边会话关系" };
    const hostAtom = host.sb;
    return linksForHost(scope.get(relation.O_), hostId, (id) => scope.get(hostAtom, id));
}

function linksForHost(
    registry: unknown,
    hostId: string,
    conversationHost: (id: ThreadId) => unknown,
): SideChatLinks {
    if (!(registry instanceof Map))
        return { kind: "unavailable", reason: "Codex 侧边会话登记表无效" };
    const links = [];
    for (const [parentThreadId, children] of registry) {
        if (!isThreadId(parentThreadId) || !Array.isArray(children) || !children.every(isThreadId))
            return { kind: "unavailable", reason: "Codex 侧边会话登记表无效" };
        const parentHost = conversationHost(parentThreadId);
        if (parentHost !== hostId) continue;
        for (const childThreadId of children) {
            if (conversationHost(childThreadId) === hostId)
                links.push({ parentThreadId, childThreadId });
        }
    }
    return { kind: "available", links };
}

async function executionDataHome(modules: DesktopModules, hostId: string) {
    const paths = exported(modules, [
        "executionPaths.readHomePaths",
        "Home directory is unavailable",
    ]);
    const readers = Object.values(paths).filter(
        (value): value is (id: string) => Promise<{ codexHome?: string }> =>
            typeof value === "function" &&
            /appServices\.executionPaths\.readHomePaths\(/.test(
                Function.prototype.toString.call(value),
            ),
    );
    if (readers.length !== 1) throw new Error("当前 Codex 版本的主机数据路径接口不可用");
    const result = await readers[0]?.(hostId);
    if (typeof result?.codexHome !== "string" || !result.codexHome.startsWith("/"))
        throw new Error("目标主机未提供可用的 Codex 数据目录");
    return result.codexHome;
}

async function boundDraft(scope: DesktopScope, draftId: string) {
    const key = Symbol.for("codex-enhancer.local-project-draft");
    const draft = Reflect.get(window, key) as ObservedDraft | undefined;
    if (draft?.id !== draftId || draft.scope !== scope) return null;
    try {
        return await draft.result;
    } finally {
        if (Reflect.get(window, key) === draft) Reflect.deleteProperty(window, key);
    }
}

async function moveSection(command: SectionMove, modules: DesktopModules, scope: DesktopScope) {
    const { sections, move } = sidebarContext(modules, scope);
    const itemKey = `codex:thread:local:${command.threadId}`;
    const ownedKey = `codex:thread:${command.hostId}:${command.threadId}`;
    const sidebarPosition = sections.find((section) => section.itemKeys.includes(ownedKey));
    if (!sections.some((section) => section.id === command.to) || typeof move !== "function") {
        throw new Error("Codex destination section is unavailable");
    }
    if (sidebarPosition && sidebarPosition.id !== command.from)
        throw new Error("Sidebar placement changed");
    await move(scope, command.to, itemKey, null, { threadHostId: command.hostId });
    return null;
}

async function desktopWorld(command: DesktopCommand): Promise<unknown> {
    if (
        window.top !== window ||
        location.origin !== "app://-" ||
        location.pathname !== "/index.html"
    ) {
        throw new Error("Codex desktop window is unavailable");
    }
    if (command.kind === "todo-native-status") return todoNative() !== undefined;
    if (command.kind === "todo-native-close") return todoNative()?.disarm(command.id);
    const modules = await loadedModules();
    const scope = appScope();
    const { accountId, userId } = desktopAccount(modules, scope);
    if (command.kind === "context")
        return {
            accountId,
            userId,
            sections: sidebarContext(modules, scope).sections,
            remoteHostNames: remoteHostNames(modules, scope),
        };
    if (accountId !== command.accountId || userId !== command.userId || scope !== appScope()) {
        throw new Error("Codex account retired");
    }
    switch (command.kind) {
        case "draft":
            return boundDraft(scope, command.draftId);
        case "project-registry":
            return nativeProjectRegistry(command, modules, scope);
        case "side-chat-links":
            return sideChatLinks(modules, scope, command.hostId);
        case "data-home": {
            const home = await executionDataHome(modules, command.hostId);
            const current = desktopAccount(modules, appScope());
            if (current.accountId !== accountId || current.userId !== userId)
                throw new Error("Codex account retired");
            return home;
        }
        case "move":
            return moveSection(command, modules, scope);
        case "todo-worktree":
            return todoWorktree(command, modules, scope);
        case "todo-native-open":
            return openComposer(command, modules, scope);
        default:
            return navigate(command, modules, scope);
    }
}

export function desktopWorldSource(command: DesktopCommand): string {
    const functions = [
        shellFibers,
        appScope,
        desktopRouter,
        resolveLocalProjectId,
        workspaceModule,
        nativeProjectServices,
        readNativeProjectRegistry,
        authenticateProjectRegistry,
        sameProjectRoots,
        remoteProjectTarget,
        createRegistryProject,
        updateRegistryProject,
        removeRegistryProject,
        nativeProjectRegistry,
        composerProject,
        todoNative,
        todoWorktree,
        registerRemoteProject,
        observeDraft,
        openComposer,
        openTodoComposer,
        navigate,
        loadedModules,
        exported,
        remoteHostNames,
        desktopAccount,
        sidebarContext,
        isThreadId,
        sideChatLinks,
        linksForHost,
        executionDataHome,
        boundDraft,
        moveSection,
        desktopWorld,
    ].map((fn) => fn.toString());
    return `(()=>{${functions.join("\n")}\nreturn desktopWorld(${JSON.stringify(command)});})()`;
}
