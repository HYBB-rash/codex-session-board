/// <reference lib="dom" />

import {
    type ComposerDraft,
    type ComposerSessionStatus,
    composerContractVersion,
} from "../../composer/contract.js";
import type {
    NativeProjectRegistry,
    NativeProjectRegistryRequest,
    NativeProjectValue,
} from "../project-management-types.js";
import type { TodoComposerBinding } from "../todo/types.js";
import { type CloudCommand, cloudWorld } from "./cloud.js";
import { type ClientCatalog, probeCloudClient, type QueryClient } from "./cloud-client-probe.js";
import { nativeNewConversationMarkers, openCloudComposer } from "./cloud-composer.js";
import { historyCommand } from "./cloud-history.js";
import {
    type LoadedConversationAtoms,
    loadedBranchSignals,
    readLoadedCloudActivity,
    waitForLoadedCloudActivity,
    waitForSubmittedCloudActivity,
} from "./cloud-loaded-activity.js";
import type { SidebarSection, SideChatLinks } from "./connection.js";
import {
    type ConversationRouter,
    canonicalCloudPath,
    cloudThreadOnRoute,
    navigateBesideBoard,
    requireBoardRoute,
    watchConversationRoute,
    watchWorkspaceRoute,
} from "./conversation-route.js";
import { accountKey, type DesktopAccount, hostId, isThreadId, type ThreadId } from "./identity.js";
import type { DesktopCommand } from "./main.js";
import {
    mainWatchAnchor,
    renderedCloudConversation,
    watchMainConversation,
} from "./main-conversation.js";
import { protectNativeModeCommands } from "./mode-commands.js";
import { productModeAttribute, readProductMode } from "./product-mode.js";

export { isThreadId } from "./identity.js";
export type { DesktopCommand, DesktopNavigation, DesktopRequest } from "./main.js";

type ComposerOpen = Extract<DesktopCommand, { kind: "new" | "todo-native-open" }>;

export type SectionMove = Extract<DesktopCommand, { kind: "move" }>;

function todoNative() {
    const hook = Reflect.get(window, "__codexEnhancerTodoNative") as
        | {
              version?: number;
              arm?: (binding: TodoComposerBinding & DesktopAccount) => void;
              isolatedDrafts?: boolean;
              disarm?: (id: string) => void;
              status?: (id: string) => ComposerSessionStatus;
              readDraft?: (id: string) => Promise<ComposerDraft>;
              restoreDraft?: (
                  id: string,
                  expected: ComposerDraft,
                  draft: ComposerDraft,
              ) => Promise<void>;
          }
        | undefined;
    return hook?.version === composerContractVersion &&
        typeof hook.arm === "function" &&
        typeof hook.disarm === "function" &&
        typeof hook.status === "function" &&
        typeof hook.readDraft === "function" &&
        typeof hook.restoreDraft === "function"
        ? {
              arm: hook.arm,
              isolatedDrafts: hook.isolatedDrafts === true,
              disarm: hook.disarm,
              status: hook.status,
              readDraft: hook.readDraft,
              restoreDraft: hook.restoreDraft,
          }
        : undefined;
}

function requireNativeComposer() {
    const native = todoNative();
    if (!native) throw new Error("Composer 契约不可用");
    return native;
}

export interface DesktopScope {
    queryClient?: QueryClient;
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
    memoizedProps?: {
        value?: { router?: DesktopRouter };
        conversationId?: unknown;
        hostId?: unknown;
    };
}

interface DesktopRouter extends ConversationRouter {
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
            prefillLocalExecution?: true;
            prefillRemoteExecutionHostId?: string;
            codexEnhancerTodoId?: string;
            sitePreviewDraft?: DesktopAccount & { projectId: string };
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
    memoizedState?: unknown;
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
    QV?: DesktopAtom<SidebarSection<string, string>[]>;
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

function elementFiber(element: Element | null): Fiber | undefined {
    const key = element && Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
    return element && key ? (Reflect.get(element, key) as Fiber | undefined) : undefined;
}

function shellFibers() {
    return elementFiber(document.querySelector("[data-app-shell-workspace]"));
}

function renderedHost(marker: Element, threadId: ThreadId) {
    for (let current = elementFiber(marker); current; current = current.return) {
        const props = current.memoizedProps;
        if (props?.conversationId === threadId && typeof props.hostId === "string")
            return hostId(props.hostId);
    }
    return null;
}

export function findAppScope(fiber: Fiber | undefined) {
    for (let current = fiber; current; current = current.return) {
        if (typeof current.type !== "function") continue;
        for (let hook = current.memoizedState; hook; hook = hook.next) {
            const scope = appScopeFromHook(hook.memoizedState);
            if (scope) return scope;
        }
    }
    return undefined;
}

function appScopeFromHook(state: unknown) {
    if (typeof state !== "object" || state === null) return undefined;
    const scope = (Array.isArray(state) ? state[0] : "current" in state && state.current) as
        | DesktopScope
        | undefined;
    return scope?.scope?.__scopeBrand === "AppScope" &&
        typeof scope.get === "function" &&
        typeof scope.set === "function"
        ? scope
        : undefined;
}

function shellScope() {
    return findAppScope(shellFibers());
}

function appScope(): DesktopScope {
    const scope = shellScope();
    if (!scope) throw new Error("Codex desktop application context is unavailable");
    return scope;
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
    const matches = Object.entries(projects).filter(([, { rootPaths }]) =>
        sameProjectRoots(rootPaths, roots),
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

const projectMethodSuffix = (hostId: string) => (hostId === "local" ? "Local" : "Remote");

function nativeProjectCapabilities(projects: NativeProjectServices["projects"], hostId: string) {
    const suffix = projectMethodSuffix(hostId);
    const has = (method: "create" | "edit" | "rename" | "remove") =>
        typeof projects?.[`${method}${suffix}`] === "function";
    return {
        canCreate: has("create"),
        canEdit: has("edit") && has("rename"),
        canRemove: has("remove"),
    };
}

async function readNativeProjectEntries(
    services: NativeProjectServices,
    hostId: string,
): Promise<NativeProjectValue[]> {
    const { projectCatalog } = services;
    if (hostId === "local" && typeof projectCatalog?.readLocalProjects === "function") {
        return Object.entries((await projectCatalog.readLocalProjects()) ?? {})
            .filter(([id]) => !id.startsWith("g-p-"))
            .map(([id, project]) => ({ id, hostId, name: project.name, roots: project.rootPaths }));
    }
    if (hostId !== "local" && typeof projectCatalog?.readRemoteProjects === "function") {
        return ((await projectCatalog.readRemoteProjects()) ?? [])
            .filter((project) => project.hostId === hostId)
            .map(remoteProjectValue);
    }
    throw new Error("当前 Codex 版本无法读取此主机的原生项目目录");
}

function assertDesktopAccount(
    expected: DesktopAccount,
    actual: DesktopAccount,
    scopeMatches?: () => boolean,
) {
    if (
        actual.accountId !== expected.accountId ||
        actual.userId !== expected.userId ||
        scopeMatches?.() === false
    )
        throw new Error("Codex account retired");
}

function sameProjectRoots(left: readonly string[], right: readonly string[]) {
    return left.length === right.length && left.every((root, index) => root === right[index]);
}

function nativeProjectMatches(
    current: NativeProjectValue | undefined,
    desired: Pick<NativeProjectValue, "name" | "roots">,
): current is NativeProjectValue {
    return current?.name === desired.name && sameProjectRoots(current.roots, desired.roots);
}

function remoteProjectValue(project: NativeRemoteProject): NativeProjectValue {
    const { id, hostId, label, remotePath } = project;
    return { id, hostId, name: label, roots: [remotePath] };
}

function remoteProjectTarget({ hostId, name, roots }: Omit<NativeProjectValue, "id">) {
    const remotePath = roots[0];
    if (!remotePath || roots.length !== 1) throw new Error("Codex 原生远程目录只接受一个工作目录");
    return { label: name, hostId, remotePath };
}

async function createRegistryProject(
    command: Extract<NativeProjectRegistryRequest, { action: "create" }>,
    projects: NonNullable<NativeProjectServices["projects"]>,
): Promise<NativeProjectValue | null> {
    const { hostId, name, roots } = command;
    if (hostId === "local") {
        const result = await projects.createLocal?.({
            name,
            sources: roots,
            appearance: null,
            initializeDefaultWorkspaceGitRepository: false,
            setActive: false,
        });
        return result ? { id: result.projectId, hostId, name, roots: result.rootPaths } : null;
    }
    const result = await projects.createRemote?.({
        ...remoteProjectTarget(command),
        appearance: null,
    });
    return result ? remoteProjectValue({ ...result, hostId }) : null;
}

async function updateRegistryProject(
    current: NativeProjectValue,
    desired: Pick<NativeProjectValue, "name" | "roots">,
    projects: NonNullable<NativeProjectServices["projects"]>,
) {
    const { id, hostId } = current;
    const { name, roots } = desired;
    if (!sameProjectRoots(current.roots, roots)) {
        if (hostId === "local")
            return projects.editLocal?.({ projectId: id, name, sources: roots });
        await projects.editRemote?.({
            project: { id, ...remoteProjectTarget({ hostId, name, roots }) },
        });
    } else if (name !== current.name) {
        await projects[`rename${projectMethodSuffix(hostId)}`]?.({ projectId: id, name });
    }
    return true;
}

function nativeServices(modules: DesktopModules): {
    appServices?: NativeProjectServices & { localThreadCatalog?: ClientCatalog };
} {
    return exported(
        modules,
        ["appServices:()=>", "setAppServices:function", "setAppHost:function"],
        false,
    );
}

async function nativeProjectRegistry(
    command: NativeProjectRegistryRequest & DesktopAccount,
    modules: DesktopModules,
    scope: DesktopScope,
): Promise<NativeProjectRegistry | NativeProjectValue | null> {
    const registry = nativeServices(modules);
    if (!registry.appServices?.projectCatalog)
        throw new Error("当前 Codex 版本的原生项目目录不可用");
    const services = registry.appServices;
    const ownedReply = <Result>(value: Result): Result => {
        const current = appScope();
        assertDesktopAccount(command, desktopAccount(modules, current), () => current === scope);
        return value;
    };
    const entries = ownedReply(await readNativeProjectEntries(services, command.hostId));
    const projects = services.projects;
    const capabilities = nativeProjectCapabilities(projects, command.hostId);
    if (command.action === "list") return { entries, ...capabilities };
    if (!projects) throw new Error("当前 Codex 版本的原生项目写入不可用");
    if (command.action === "create") {
        if (!capabilities.canCreate) throw new Error("当前 Codex 版本无法新建此主机的原生项目");
        return ownedReply(await createRegistryProject(command, projects));
    }
    const current = entries.find(({ id }) => id === command.projectId);
    if (!nativeProjectMatches(current, command.expected))
        throw new Error("Codex 原生项目已变更，请重新核对");
    if (command.action === "remove") {
        if (!capabilities.canRemove) throw new Error("当前 Codex 版本无法移除此主机的原生项目");
        await projects[`remove${projectMethodSuffix(current.hostId)}`]?.(current.id);
        return ownedReply(null);
    }
    if (!capabilities.canEdit) throw new Error("当前 Codex 版本无法编辑此主机的原生项目");
    if (!(await updateRegistryProject(current, command, projects))) return null;
    const readback = ownedReply(await readNativeProjectEntries(services, command.hostId));
    const updated = readback.find(({ id }) => id === current.id);
    return nativeProjectMatches(updated, command) ? updated : null;
}

function composerProject(command: ComposerOpen, workspace: WorkspaceModule, scope: DesktopScope) {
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

function registerRemoteProject(command: ComposerOpen, modules: DesktopModules) {
    const initialPath = command.roots[0];
    if (command.hostId === "local" || command.roots.length !== 1 || !initialPath)
        throw new Error("Codex 尚未登记此项目，请在原生项目设置中核对目录");
    const host: HostMessageModule = exported(modules, [
        "dispatchHostMessage(e){",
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

async function openComposer(command: ComposerOpen, modules: DesktopModules, scope: DesktopScope) {
    requireBoardRoute(command.boardRoute);
    const workspace =
        command.projectId === null && command.hostId === "local" ? {} : workspaceModule(modules);
    const activeProject = composerProject(command, workspace, scope);
    if (activeProject === undefined) return registerRemoteProject(command, modules);
    const composer: ComposerModule = exported(modules, nativeNewConversationMarkers);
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
            (sitePreviewDraft) =>
                navigateBesideBoard(command.boardRoute, "/", () =>
                    start(scope, {
                        ...options,
                        ...(command.hostId === "local" && { prefillLocalExecution: true }),
                        codexEnhancerTodoId: command.binding.id,
                        ...(sitePreviewDraft && { sitePreviewDraft }),
                    }),
                ),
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
    await navigateBesideBoard(command.boardRoute, "/", () => start(scope, options));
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
    start: (sitePreviewDraft?: DesktopAccount & { projectId: string }) => unknown,
) {
    const native = todoNative();
    if (!native) throw new Error("此 Codex 版本暂不支持 TODO");
    const { binding, accountId, userId } = command;
    native.arm({ ...binding, accountId, userId });
    try {
        await start(
            native.isolatedDrafts ? { accountId, userId, projectId: binding.id } : undefined,
        );
        for (let attempt = 0; attempt < 120; attempt++) {
            const status = native.status(binding.id);
            if (status.kind === "ready" || status.kind === "saving") return "composer";
            if (status.kind === "failed") throw new Error(status.reason);
            if (status.kind === "released") throw new Error("原生输入栏会话已释放");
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

async function navigate(command: Extract<DesktopCommand, { kind: "open" | "settings" }>) {
    if (command.kind === "settings") {
        await desktopRouter().navigate("/remote-connections");
        return null;
    }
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
    const path = `/local/${encodeURIComponent(command.threadId)}?${query}`;
    await navigateBesideBoard(command.boardRoute, path, () => desktopRouter().navigate(path));
    return null;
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

function desktopAccountAtoms(modules: DesktopModules) {
    const auth: AuthModule = exported(modules, [
        "chatGptAuthenticatedAccountId$:()=>",
        "chatGptAuthenticatedUserId$:()=>",
    ]);
    const account = auth.chatGptAuthenticatedAccountId$;
    const user = auth.chatGptAuthenticatedUserId$;
    if (!account || !user) throw new Error("Codex account capabilities are unavailable");
    return { account, user };
}

function readDesktopAccount(
    scope: Pick<DesktopScope, "get">,
    { account, user }: ReturnType<typeof desktopAccountAtoms>,
) {
    const accountId = scope.get(account);
    const userId = scope.get(user);
    return accountId && userId ? { accountId, userId } : undefined;
}

function desktopAccount(modules: DesktopModules, scope: DesktopScope) {
    const account = readDesktopAccount(scope, desktopAccountAtoms(modules));
    if (!account) throw new Error("Codex sign-in is required");
    return account;
}

function watchMain(modules: DesktopModules, id: string) {
    const anchor = document.querySelector(`[${mainWatchAnchor}="${id}"]`);
    if (!anchor) return false;
    protectWindowCommands(modules);
    const atoms = desktopAccountAtoms(modules);
    const mode: { lP?: DesktopAtom<unknown> } = exported(
        modules,
        ["sidebarProductModeAccountKey:", "sidebarProductMode:", "lP:", "non_coding"],
        false,
    );
    let serverId: DesktopAtom<unknown> | undefined;
    let owner: DesktopScope | undefined;
    let refresh: (() => void) | undefined;
    let detach: (() => void) | undefined;
    return watchMainConversation(
        anchor,
        desktopRouter(),
        renderedHost,
        (draftId) => {
            serverId ??= cloudServerIdAtom(modules);
            return serverId && owner?.get(serverId, draftId);
        },
        () => {
            const scope = shellScope();
            if (scope !== owner) {
                detach?.();
                owner = scope;
                detach = scope?.watch?.((reader) => {
                    readDesktopAccount(reader, atoms);
                    const native = mode.lP && readProductMode(reader.get(mode.lP));
                    if (!native) anchor.removeAttribute(productModeAttribute);
                    else if (anchor.getAttribute(productModeAttribute) !== native)
                        anchor.setAttribute(productModeAttribute, native);
                    queueMicrotask(() => refresh?.());
                });
            }
            const account = scope && detach ? readDesktopAccount(scope, atoms) : undefined;
            return account ? accountKey(account) : undefined;
        },
        (update) => {
            refresh = update;
            return () => {
                refresh = undefined;
                detach?.();
                anchor.removeAttribute(productModeAttribute);
            };
        },
    );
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

export function isNativeDesktopWindow(): boolean {
    return (
        window.top === window &&
        location.origin === "app://-" &&
        location.pathname === "/index.html"
    );
}

function cloudActivityAtoms(modules: DesktopModules): LoadedConversationAtoms {
    return exported(
        modules,
        [
            "jS:()=>",
            "jT:()=>",
            "BC:()=>",
            "qG:()=>",
            "Lk:()=>",
            "Jv:()=>",
            "Od:()=>",
            "H:()=>",
            "iU:()=>",
        ],
        false,
    );
}

function visibleCloudConversation(
    scope: DesktopScope,
    { jS }: LoadedConversationAtoms,
    id: ThreadId,
) {
    return renderedCloudConversation(id, (key) => jS && scope.get(jS, key));
}

async function visibleCloudActivity(
    { id, hint, waitForTerminal }: Extract<CloudCommand, { action: "loaded-activity" }>,
    modules: DesktopModules,
    scope: DesktopScope,
    lifetime: AbortController,
    current: () => void,
) {
    const router = desktopRouter();
    const path = canonicalCloudPath(router.state?.location?.pathname);
    if (cloudThreadOnRoute(path) !== id) return null;
    const native = cloudActivityAtoms(modules);
    const before = visibleCloudConversation(scope, native, id);
    if (!before) return null;
    const stopRoute = router.subscribe?.((state) => {
        if (canonicalCloudPath(state.location?.pathname) !== path) lifetime.abort();
    });
    window.addEventListener("pagehide", () => lifetime.abort(), { signal: lifetime.signal });
    try {
        const activity = await waitForLoadedCloudActivity(
            scope,
            native,
            id,
            hint,
            lifetime.signal,
            waitForTerminal,
            before.thread.draftId,
        );
        current();
        const after = visibleCloudConversation(scope, native, id);
        return !lifetime.signal.aborted &&
            canonicalCloudPath(router.state?.location?.pathname) === path &&
            after?.page === before.page &&
            after.thread.draftId === before.thread.draftId
            ? activity
            : null;
    } finally {
        stopRoute?.();
        lifetime.abort();
    }
}

function currentClientTurn(modules: DesktopModules, scope: DesktopScope) {
    const id = cloudThreadOnRoute(desktopRouter().state?.location?.pathname);
    if (!id) return;
    const native = cloudActivityAtoms(modules);
    const visible = visibleCloudConversation(scope, native, id);
    const activity = visible
        ? readLoadedCloudActivity(scope, native, id, undefined, visible.thread.draftId)
        : null;
    return { id, activity };
}

async function desktopCloudCommand(
    command: CloudCommand,
    modules: DesktopModules,
    scope: DesktopScope,
    account: DesktopAccount,
) {
    const atoms = desktopAccountAtoms(modules);
    if (!scope.watch) throw new Error("此 App 构建无法观察工作区切换");
    const lifetime = new AbortController();
    let retired = false;
    const detach = scope.watch?.((reader) => {
        const identity = readDesktopAccount(reader, atoms);
        if (!identity || accountKey(account) !== accountKey(identity)) {
            retired = true;
            lifetime.abort();
        }
    });
    const current = () => {
        const identity = readDesktopAccount(scope, atoms);
        if (retired || !identity) throw new Error("Codex account retired");
        assertDesktopAccount(account, identity, () => scope === appScope());
    };
    try {
        current();
        if (command.action === "sync-page" || command.action === "stop-sync")
            return await historyCommand(
                command,
                account,
                (markers) => exported(modules, markers),
                current,
                lifetime.signal,
            );
        if (command.action === "loaded-activity")
            return await visibleCloudActivity(command, modules, scope, lifetime, current);
        if (command.action === "submitted-activity") {
            window.addEventListener("pagehide", () => lifetime.abort(), {
                signal: lifetime.signal,
            });
            const activity = await waitForSubmittedCloudActivity(
                scope,
                cloudActivityAtoms(modules),
                command.id,
                command.draftId,
                lifetime.signal,
            );
            current();
            return lifetime.signal.aborted ? null : activity;
        }
        if (command.action === "client-probe")
            return await probeCloudClient(
                scope,
                nativeServices(modules).appServices?.localThreadCatalog,
                account,
                current,
                () => desktopRouter().state?.location?.pathname,
            );
        if (command.action === "new") {
            if (!navigator.onLine) throw new Error("客户端已离线");
            await openCloudComposer(
                command,
                scope,
                (markers) => exported(modules, markers),
                current,
                (route, start) => navigateBesideBoard(route, "/", start),
                (id, settled) => {
                    const serverId = cloudServerIdAtom(modules);
                    if (!serverId) return undefined;
                    return scope.watch?.((reader) => {
                        const identity = readDesktopAccount(reader, atoms);
                        if (!identity || accountKey(identity) !== accountKey(account)) {
                            settled(null);
                            return;
                        }
                        const result = reader.get(serverId, id);
                        if (!isThreadId(result)) return;
                        try {
                            current();
                        } catch {
                            settled(null);
                            return;
                        }
                        settled(result);
                    });
                },
            );
            current();
            return null;
        }
        return await cloudWorld(
            command,
            scope,
            (markers) => exported(modules, markers),
            current,
            (path, route) =>
                navigateBesideBoard(
                    route,
                    path,
                    () => desktopRouter().navigate(path),
                    command.action === "open" ? command.openAttempt : undefined,
                ),
            nativeServices(modules).appServices?.localThreadCatalog,
            () => navigator.onLine,
            () => currentClientTurn(modules, scope),
            loadedBranchSignals(scope, cloudActivityAtoms(modules)),
        );
    } finally {
        lifetime.abort();
        detach?.();
    }
}

function cloudServerIdAtom(modules: DesktopModules) {
    const native: { jS?: DesktopAtom<unknown> } = exported(
        modules,
        ["jS:()=>", "jT:()=>", "BC:()=>", "qG:()=>", "Lk:()=>"],
        false,
    );
    return native.jS;
}

function cloudDraftResolver(modules: DesktopModules) {
    try {
        const serverId = cloudServerIdAtom(modules);
        if (!serverId) return undefined;
        const scope = appScope();
        const atoms = desktopAccountAtoms(modules);
        const owner = readDesktopAccount(scope, atoms);
        if (!owner) return undefined;
        return (id: string) => {
            try {
                const account = readDesktopAccount(scope, atoms);
                if (!account || accountKey(account) !== accountKey(owner) || scope !== appScope())
                    return undefined;
                const result = scope.get(serverId, id);
                return isThreadId(result) ? result : undefined;
            } catch {
                return undefined;
            }
        };
    } catch {
        return undefined;
    }
}

function protectWindowCommands(modules: DesktopModules) {
    const registry = exported(
        modules,
        ["chat-search-command-menu", '"keyboard_shortcut"', "aP:function", "zf:function"],
        false,
    );
    protectNativeModeCommands(document.documentElement, registry);
}

async function watchDesktopWorkspace(id: string, retireOnNavigation: boolean) {
    const modules = await loadedModules().catch(() => undefined);
    const watching = watchWorkspaceRoute(
        desktopRouter(),
        id,
        modules && cloudDraftResolver(modules),
        retireOnNavigation,
    );
    if (watching && modules) protectWindowCommands(modules);
    return watching;
}

export async function desktopWorld(command: DesktopCommand | CloudCommand): Promise<unknown> {
    if (!isNativeDesktopWindow()) throw new Error("Codex desktop window is unavailable");
    switch (command.kind) {
        case "todo-native-status":
            return todoNative() !== undefined;
        case "todo-native-close":
            return todoNative()?.disarm(command.id);
        case "composer-status":
            return (
                todoNative()?.status(command.id) ?? {
                    kind: "failed",
                    reason: "Composer 契约不可用",
                }
            );
        case "composer-read":
            return requireNativeComposer().readDraft(command.id);
        case "composer-restore":
            return requireNativeComposer().restoreDraft(
                command.id,
                command.expected,
                command.draft,
            );
    }
    if (command.kind === "watch-workspace")
        return watchDesktopWorkspace(command.id, command.retireOnNavigation);
    const modules = await loadedModules();
    if (command.kind === "watch-main-conversation") return watchMain(modules, command.id);
    const scope = appScope();
    const account = desktopAccount(modules, scope);
    if (command.kind === "context")
        return {
            ...account,
            sections: sidebarContext(modules, scope).sections,
            remoteHostNames: remoteHostNames(modules, scope),
        };
    const owner = command.kind === "watch-conversation" ? command.target : command;
    assertDesktopAccount(owner, account, () => scope === appScope());
    switch (command.kind) {
        case "cloud":
            return desktopCloudCommand(command, modules, scope, account);
        case "watch-conversation": {
            const { target, id } = command;
            const router = desktopRouter();
            if (!("cloud" in target)) return watchConversationRoute(router, target, id);
            const atoms = desktopAccountAtoms(modules);
            return watchConversationRoute(router, target, id, (retire) =>
                scope.watch?.((reader) => {
                    const current = readDesktopAccount(reader, atoms);
                    if (!current || accountKey(current) !== accountKey(target)) retire();
                }),
            );
        }
        case "draft":
            return boundDraft(scope, command.draftId);
        case "project-registry":
            return nativeProjectRegistry(command, modules, scope);
        case "side-chat-links":
            return sideChatLinks(modules, scope, command.hostId);
        case "data-home": {
            const home = await executionDataHome(modules, command.hostId);
            assertDesktopAccount(account, desktopAccount(modules, appScope()));
            return home;
        }
        case "move":
            return moveSection(command, modules, scope);
        case "todo-worktree":
            return todoWorktree(command, modules, scope);
        case "new":
        case "todo-native-open":
            return openComposer(command, modules, scope);
        default:
            return navigate(command);
    }
}
