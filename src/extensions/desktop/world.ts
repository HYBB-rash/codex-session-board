/// <reference lib="dom" />

import { cloudIssue } from "../../i18n/wire/cloud.js";
import { desktopWorldIssue } from "../../i18n/wire/desktopWorld.js";
import { sideChatIssue } from "../../i18n/wire/sideChat.js";
import type {
    NativeProjectRegistry,
    NativeProjectRegistryRequest,
    NativeProjectValue,
} from "../project-management-types.js";
import { type CloudCommand, cloudWorld } from "./cloud.js";
import { finishedArchives } from "./cloud-archive.js";
import type { NativeReplyCheck } from "./cloud-bound-turns.js";
import { type ClientCatalog, probeCloudClient, type QueryClient } from "./cloud-client-probe.js";
import {
    activeCloudDraft,
    assignedCloudDraft,
    nativeNewConversationMarkers,
    openCloudComposer,
} from "./cloud-composer.js";
import { cloudDraftModel } from "./cloud-draft-model.js";
import { historyCommand } from "./cloud-history.js";
import {
    type LoadedConversationAtoms,
    loadedBranchSignals,
    loadedConflict,
    readCurrentCloudActivity,
    waitForLoadedCloudActivity,
    waitForSubmittedCloudActivity,
} from "./cloud-loaded-activity.js";
import {
    cloudActivityAtoms,
    cloudOperation,
    draftServerAtom,
    loadedTrail,
} from "./cloud-modules.js";
import { nativeCloudMarkers } from "./cloud-native-actions.js";
import { watchClientCache } from "./cloud-passive.js";
import type { SidebarSection, SideChatLinks } from "./connection.js";
import {
    boardLocalDraft,
    type ConversationRouter,
    canonicalCloudPath,
    cloudThreadOnRoute,
    navigateBesideBoard,
    requireBoardRoute,
    submittedLocalDraft,
    watchConversationRoute,
    watchWorkspaceRoute,
} from "./conversation-route.js";
import { dataHomePath } from "./host-path.js";
import { accountKey, type DesktopAccount, hostId, isThreadId, type ThreadId } from "./identity.js";
import { type LocalProjectServices, readLocalMemberships } from "./local-projects.js";
import type { DesktopCommand } from "./main.js";
import {
    mainWatchAnchor,
    renderedCloudConversation,
    watchMainConversation,
} from "./main-conversation.js";
import { protectNativeModeCommands } from "./mode-commands.js";
import {
    conversationHosts,
    type DesktopModules,
    draftAtoms,
    exported,
    hostMessages,
    modeCommands,
    projectAtoms,
    remoteConnections,
    sidebarMode,
    sidebarSections,
    sideChatIndex,
} from "./native-modules.js";
import { productModeAttribute, readProductMode } from "./product-mode.js";
import { desktopModulesForBuild, recognizedEntry, sidebarBuild } from "./renderer.js";

export { isThreadId } from "./identity.js";
export type { DesktopCommand, DesktopNavigation, DesktopRequest } from "./main.js";

type ComposerOpen = Extract<DesktopCommand, { kind: "new" }>;

export type SectionMove = Extract<DesktopCommand, { kind: "move" }>;

export interface DesktopScope {
    queryClient?: QueryClient;
    get<T>(atom: DesktopAtom<T>, key?: string | { name: "chatgpt" }): T;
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

interface NativeProjectServices extends LocalProjectServices {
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
    binding(): string | null;
    cancel(): void;
}

const localDraft = Symbol.for("codex-enhancer.local-project-draft");

function observedDraft() {
    return Reflect.get(window, localDraft) as ObservedDraft | undefined;
}

function releaseDraft(draft: ObservedDraft) {
    if (observedDraft() === draft) Reflect.deleteProperty(window, localDraft);
}

export async function afterLocalDraftBinding(
    id: string,
    signal: AbortSignal,
    read: () => Promise<unknown>,
) {
    const draft = observedDraft();
    if (draft?.id !== id) return null;
    signal.addEventListener("abort", draft.cancel, { once: true });
    try {
        if (signal.aborted) draft.cancel();
        if (!(await draft.result) || signal.aborted || observedDraft() !== draft) return null;
        return await read();
    } finally {
        signal.removeEventListener("abort", draft.cancel);
        releaseDraft(draft);
    }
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
    parents?: DesktopAtom<unknown>;
    children?: DesktopAtom<unknown>;
    O_?: DesktopAtom<unknown>;
}

interface ConversationHostModule {
    sb?: DesktopAtom<unknown>;
}

function elementFiber(element: Element | null): Fiber | undefined {
    const key = element && Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
    return element && key ? (Reflect.get(element, key) as Fiber | undefined) : undefined;
}

function shellFibers(mark?: Mark) {
    mark?.("workspace");
    const workspace = document.querySelector("[data-app-shell-workspace]");
    if (!workspace) return;
    mark?.("fiber");
    return elementFiber(workspace);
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

export type ContextStage =
    | "window"
    | "modules"
    | "workspace"
    | "fiber"
    | "app-scope"
    | "account-atoms"
    | "account-read"
    | "sign-in"
    | "sections"
    | "remote-names"
    | "ready";
type Mark = (stage: ContextStage) => void;

function shellScope(mark?: Mark) {
    const fiber = shellFibers(mark);
    if (!fiber) return;
    mark?.("app-scope");
    return findAppScope(fiber);
}

function appScope(mark?: Mark): DesktopScope {
    const scope = shellScope(mark);
    if (!scope) throw new Error(desktopWorldIssue.context);
    return scope;
}

function desktopRouter(): DesktopRouter {
    for (let current = shellFibers(); current; current = current.return) {
        const router = current.memoizedProps?.value?.router;
        if (typeof router?.navigate === "function") return router;
    }
    throw new Error(desktopWorldIssue.navigation);
}

export function resolveLocalProjectId(projects: LocalProjects, projectId: string, roots: string[]) {
    const canonical = projects[projectId]?.rootPaths[0];
    if (canonical && roots.includes(canonical)) return projectId;
    if (roots.length === 0) return undefined;
    const matches = Object.entries(projects).filter(([, { rootPaths }]) =>
        sameProjectRoots(rootPaths, roots),
    );
    if (matches.length > 1) throw new Error(desktopWorldIssue.ambiguous);
    return matches[0]?.[0];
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
    throw new Error(desktopWorldIssue.read);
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
        throw new Error(desktopWorldIssue.retired);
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
    if (!remotePath || roots.length !== 1) throw new Error(desktopWorldIssue.directory);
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
    if (!registry.appServices?.projectCatalog) throw new Error(desktopWorldIssue.catalog);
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
    if (!projects) throw new Error(desktopWorldIssue.write);
    if (command.action === "create") {
        if (!capabilities.canCreate) throw new Error(desktopWorldIssue.create);
        return ownedReply(await createRegistryProject(command, projects));
    }
    const current = entries.find(({ id }) => id === command.projectId);
    if (!nativeProjectMatches(current, command.expected))
        throw new Error(desktopWorldIssue.changed);
    if (command.action === "remove") {
        if (!capabilities.canRemove) throw new Error(desktopWorldIssue.remove);
        await projects[`remove${projectMethodSuffix(current.hostId)}`]?.(current.id);
        return ownedReply(null);
    }
    if (!capabilities.canEdit) throw new Error(desktopWorldIssue.edit);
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
        throw new Error(desktopWorldIssue.missing);
    const host: HostMessageModule = hostMessages(modules);
    if (!host.O1) throw new Error(desktopWorldIssue.register);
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

export async function observeLocalDraft(
    scope: DesktopScope,
    router: ConversationRouter,
    drafts: DraftModule,
    target: {
        selection: WorkspaceModule["Gt"];
        projectId: string;
        previous: string | undefined;
        current(reader: Pick<DesktopScope, "get">): boolean;
    },
) {
    const { RH, Tl } = drafts;
    const { selection, projectId, previous } = target;
    if (!scope.watch || !RH || !Tl || !selection) return;
    const selected = (reader: Pick<DesktopScope, "get">) => {
        const active = reader.get(selection);
        return active?.type === "local" && active.projectId === projectId;
    };
    let id: string;
    for (let attempt = 0; ; attempt++) {
        id = scope.get(RH, "new-conversation");
        if (id.startsWith("client-new-thread:") && id !== previous && selected(scope)) break;
        if (attempt === 10) return;
        await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
    }

    observedDraft()?.cancel();
    let finish!: (threadId: string | null) => void;
    const result = new Promise<string | null>((resolve) => {
        finish = resolve;
    });
    const cancel = () => finish(null);
    const leave = router.subscribe?.(({ location }) => {
        if (location?.pathname !== "/" && !submittedLocalDraft(location, id)) cancel();
    });
    const draft: ObservedDraft = { id, scope, result, cancel, binding: () => scope.get(Tl, id) };
    Reflect.set(window, localDraft, draft);
    const stop = scope.watch((reader) => {
        if (!target.current(reader) || !selected(reader)) return cancel();
        const { get } = reader;
        const threadId = get(Tl, id);
        if (threadId) return finish(threadId);
        if (get(RH, "new-conversation") !== id && !submittedLocalDraft(router.state?.location, id))
            cancel();
    });
    void result.then(() => {
        stop();
        leave?.();
    });
    return { draftId: id };
}

async function openComposer(command: ComposerOpen, modules: DesktopModules, scope: DesktopScope) {
    const anchor = requireBoardRoute(command.boardRoute);
    const workspace: WorkspaceModule =
        command.projectId === null && command.hostId === "local" ? {} : projectAtoms(modules);
    const activeProject = composerProject(command, workspace, scope);
    if (activeProject === undefined) return registerRemoteProject(command, modules);
    const composer: ComposerModule = exported(modules, nativeNewConversationMarkers);
    const start = composer.startNewConversation;
    if (!start) throw new Error(desktopWorldIssue.composer);
    const options = {
        activeProject,
        codexAppMode: "codex" as const,
        freshDraft: true as const,
        prefillComposerMode: "local" as const,
        ...(command.hostId === "local" ? {} : { prefillRemoteExecutionHostId: command.hostId }),
    };
    const drafts: DraftModule = activeProject?.projectKind === "local" ? draftAtoms(modules) : {};
    const previous = drafts.RH && scope.get(drafts.RH, "new-conversation");
    await navigateBesideBoard(command.boardRoute, "/", () => start(scope, options));
    if (activeProject?.projectKind === "local") {
        const account = desktopAccountAtoms(modules);
        const draft = await observeLocalDraft(scope, desktopRouter(), drafts, {
            selection: workspace.Gt,
            projectId: activeProject.projectId,
            previous,
            current(reader) {
                readDesktopAccount(reader, account);
                const current = readDesktopAccount(scope, account);
                return !!current && accountKey(current) === accountKey(command);
            },
        });
        if (draft) anchor?.setAttribute(boardLocalDraft, draft.draftId);
        return draft ?? "composer";
    }
    return "composer";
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
    const entry = recognizedEntry();
    const build = sidebarBuild();
    const scripts = entry
        ? [entry]
        : document.querySelectorAll<HTMLScriptElement>("script[type=module][src]");
    for (const script of scripts) {
        const url = new URL(script.src);
        if (url.origin !== location.origin || !url.pathname.startsWith("/assets/")) continue;
        const module = (await import(url.href)) as { __webpack_require__?: DesktopModules };
        if (!module.__webpack_require__?.m) continue;
        if (entry !== recognizedEntry() || script.src !== url.href || build !== sidebarBuild())
            throw new Error(desktopWorldIssue.entry);
        return desktopModulesForBuild(module.__webpack_require__, build);
    }
    throw new Error(desktopWorldIssue.modules);
}

function remoteHostNames(modules: DesktopModules, scope: DesktopScope): Record<string, string> {
    const connections: RemoteConnectionsModule = remoteConnections(modules);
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
    if (!account || !user) throw new Error(desktopWorldIssue.account);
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

function desktopAccount(modules: DesktopModules, scope: DesktopScope, mark?: Mark) {
    mark?.("account-atoms");
    const atoms = desktopAccountAtoms(modules);
    mark?.("account-read");
    const account = readDesktopAccount(scope, atoms);
    if (!account) {
        mark?.("sign-in");
        throw new Error(desktopWorldIssue.login);
    }
    return account;
}

function watchMain(modules: DesktopModules, id: string) {
    const anchor = document.querySelector(`[${mainWatchAnchor}="${id}"]`);
    if (!anchor) return false;
    protectWindowCommands(modules);
    const atoms = desktopAccountAtoms(modules);
    const mode: { lP?: DesktopAtom<unknown> } = sidebarMode(modules);
    let serverId: DesktopAtom<unknown> | undefined;
    let owner: DesktopScope | undefined;
    let refresh: (() => void) | undefined;
    let detach: (() => void) | undefined;
    return watchMainConversation(
        anchor,
        desktopRouter(),
        renderedHost,
        (draftId) => {
            serverId ??= draftServerAtom(modules);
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
    const sidebar: SidebarModule = sidebarSections(modules);
    const current = sidebar.QV && scope.get(sidebar.QV);
    return { sections: Array.isArray(current) ? current : [], move: sidebar.f2 };
}

const invalidSideChats = { kind: "unavailable", reason: sideChatIssue.invalidIndex } as const;

function sideChatSource({ parents, children, O_ }: SideChatRelationModule, scope: DesktopScope) {
    if (O_) {
        const registry = scope.get(O_);
        if (!(registry instanceof Map)) return invalidSideChats;
        return { parents: registry.keys(), children: (id: ThreadId): unknown => registry.get(id) };
    }
    if (!parents || !children) return;
    const index = scope.get(parents);
    if (!(index instanceof Set)) return invalidSideChats;
    return { parents: index, children: (id: ThreadId) => scope.get(children, id) };
}

export function sideChatLinks(
    modules: DesktopModules,
    scope: DesktopScope,
    hostId: string,
): SideChatLinks {
    const host: ConversationHostModule = conversationHosts(modules);
    const hostAtom = host.sb;
    const source = sideChatSource(sideChatIndex(modules), scope);
    if (!hostAtom || !source) return { kind: "unavailable", reason: sideChatIssue.unsupported };
    if ("kind" in source) return source;
    const links = [];
    for (const parentThreadId of source.parents) {
        if (!isThreadId(parentThreadId)) return invalidSideChats;
        if (scope.get(hostAtom, parentThreadId) !== hostId) continue;
        const rows = source.children(parentThreadId);
        if (!Array.isArray(rows) || !rows.every(isThreadId)) return invalidSideChats;
        const owned = rows.filter((id) => scope.get(hostAtom, id) === hostId);
        for (const childThreadId of owned) links.push({ parentThreadId, childThreadId });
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
    if (readers.length !== 1) throw new Error(desktopWorldIssue.dataPath);
    const result = await readers[0]?.(hostId);
    const home = dataHomePath(result?.codexHome);
    if (!home) throw new Error(desktopWorldIssue.dataHome);
    return home;
}

export async function boundDraft(scope: DesktopScope, draftId: string) {
    const draft = observedDraft();
    if (draft?.id !== draftId || draft.scope !== scope) return null;
    try {
        const id = await draft.result;
        return id && observedDraft() === draft && draft.binding() === id ? id : null;
    } finally {
        releaseDraft(draft);
    }
}

async function moveSection(command: SectionMove, modules: DesktopModules, scope: DesktopScope) {
    const { sections, move } = sidebarContext(modules, scope);
    const itemKey = `codex:thread:local:${command.threadId}`;
    const ownedKey = `codex:thread:${command.hostId}:${command.threadId}`;
    const sidebarPosition = sections.find((section) => section.itemKeys.includes(ownedKey));
    if (!sections.some((section) => section.id === command.to) || typeof move !== "function") {
        throw new Error(desktopWorldIssue.destination);
    }
    if (sidebarPosition && sidebarPosition.id !== command.from)
        throw new Error(desktopWorldIssue.moved);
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

function loadedExport(modules: DesktopModules, markers: string[], name: string) {
    const cache = modules.c;
    if (!cache) return;
    const keys = Object.keys(cache).filter((key) => {
        const source = modules.m[key]?.toString() ?? "";
        return markers.every((marker) => source.includes(marker));
    });
    const key = keys[0];
    return key && keys.length === 1 ? cache[key]?.exports?.[name] : undefined;
}

function nativeReplyCheck(modules: DesktopModules, scope: DesktopScope): NativeReplyCheck {
    let trail: unknown, classify: unknown;
    return (id, turn, reply, prior) => {
        try {
            trail ??=
                loadedTrail(modules) ??
                loadedExport(
                    modules,
                    ["g4:()=>", "gd:()=>", "current_node:", "mapping:", "follow-up"],
                    "g4",
                );
            classify ??= loadedExport(
                modules,
                [
                    "X:function(",
                    "finished_partial_completion",
                    "reasoning_cancelled",
                    "merged_message_id",
                ],
                "X",
            );
            if (!trail || typeof classify !== "function") return false;
            const path = scope.get(trail as DesktopAtom<unknown>, id);
            if (!Array.isArray(path) || path.at(-1)?.id !== reply) return false;
            const result = classify(path, turn, prior);
            return result?.outcome === "success" && result.message === path.at(-1);
        } catch {
            return false;
        }
    };
}

function visibleCloudConversation(
    scope: DesktopScope,
    { jS }: LoadedConversationAtoms,
    id: ThreadId,
) {
    return renderedCloudConversation(id, (key) => jS && scope.get(jS, key));
}

async function visibleCloudActivity(
    command: Extract<CloudCommand, { action: "loaded-activity" }>,
    modules: DesktopModules,
    scope: DesktopScope,
    lifetime: AbortController,
    current: () => void,
) {
    const { id, hint, waitForTerminal } = command;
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
        if (
            activity?.phase.terminal &&
            watchClientCache(
                window,
                scope.queryClient,
                accountKey(command),
            )?.branches?.bound.handedOff(id, hint.turnId)
        )
            return null;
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

function currentClientTurn(
    native: LoadedConversationAtoms,
    scope: DesktopScope,
    stop?: HTMLButtonElement,
    signals?: ReturnType<typeof loadedBranchSignals>,
) {
    const id = cloudThreadOnRoute(desktopRouter().state?.location?.pathname);
    if (!id) return;
    const visible = visibleCloudConversation(scope, native, id);
    if (
        stop &&
        (!visible?.page.contains(stop) ||
            stop
                .closest("[data-app-shell-focus-area]")
                ?.getAttribute("data-app-shell-focus-area") !== "main")
    )
        return;
    const activity = visible
        ? readCurrentCloudActivity(
              scope,
              native,
              id,
              visible.thread.draftId,
              undefined,
              signals?.bound.retry(id),
          )
        : null;
    return {
        id,
        activity,
        submission:
            !stop && visible?.thread.draftId
                ? activeCloudDraft(scope, native, id, visible.thread.draftId, activity)
                : undefined,
        conflict: visible && !activity ? loadedConflict(scope, native, id) : undefined,
    };
}

async function desktopCloudCommand(
    command: CloudCommand,
    modules: DesktopModules,
    scope: DesktopScope,
    account: DesktopAccount,
) {
    const atoms = desktopAccountAtoms(modules);
    if (!scope.watch) throw new Error(desktopWorldIssue.workspace);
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
        if (retired || !identity) throw new Error(desktopWorldIssue.retired);
        assertDesktopAccount(account, identity, () => scope === appScope());
    };
    try {
        current();
        if (command.action === "sync-page" || command.action === "stop-sync") {
            const finished = finishedArchives(command, account, scope, () =>
                cloudOperation(modules, nativeCloudMarkers, false),
            );
            const page = await historyCommand(
                command,
                account,
                (markers) => cloudOperation(modules, markers),
                current,
                lifetime.signal,
            );
            return page && finished.length ? { ...page, finishedArchives: finished } : page;
        }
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
            if (!navigator.onLine) throw new Error(cloudIssue.offline);
            await openCloudComposer(
                command,
                scope,
                (markers) => cloudOperation(modules, markers),
                current,
                (route, start) => navigateBesideBoard(route, "/", start),
                (id, settled) => {
                    const activity = cloudActivityAtoms(modules);
                    if (!activity.jS) return undefined;
                    return scope.watch?.((reader) => {
                        const identity = readDesktopAccount(reader, atoms);
                        if (!identity || accountKey(identity) !== accountKey(account)) {
                            settled(null);
                            return;
                        }
                        const result = assignedCloudDraft(reader, activity, id, command.projectId);
                        if (!result) return;
                        try {
                            current();
                        } catch {
                            settled(null);
                            return;
                        }
                        settled(result);
                    });
                },
                () => cloudDraftModel(modules, scope, command.mode, lifetime.signal),
            );
            current();
            return null;
        }
        const activityAtoms = cloudActivityAtoms(modules);
        return await cloudWorld(
            command,
            scope,
            (markers) => cloudOperation(modules, markers),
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
            (signals) => currentClientTurn(activityAtoms, scope, undefined, signals),
            loadedBranchSignals(
                scope,
                activityAtoms,
                nativeReplyCheck(modules, scope),
                (button) => {
                    current();
                    return currentClientTurn(activityAtoms, scope, button);
                },
            ),
        );
    } finally {
        lifetime.abort();
        detach?.();
    }
}

function cloudDraftResolver(modules: DesktopModules) {
    try {
        const serverId = draftServerAtom(modules);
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
    protectNativeModeCommands(document.documentElement, modeCommands(modules));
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

function readContext(modules: DesktopModules, mark?: Mark) {
    const scope = appScope(mark);
    const account = desktopAccount(modules, scope, mark);
    mark?.("sections");
    const { sections } = sidebarContext(modules, scope);
    mark?.("remote-names");
    const names = remoteHostNames(modules, scope);
    return { ...account, sections, remoteHostNames: names };
}

export async function sampleDesktopContext(load = loadedModules) {
    let stage: ContextStage = "window";
    try {
        if (!isNativeDesktopWindow()) return { stage };
        stage = "modules";
        const value = readContext(await load(), (step) => {
            stage = step;
        });
        return { stage: "ready" as const, value };
    } catch {
        return { stage };
    }
}

export async function desktopWorld(command: DesktopCommand | CloudCommand): Promise<unknown> {
    if (!isNativeDesktopWindow()) throw new Error(desktopWorldIssue.window);
    if (command.kind === "watch-workspace")
        return watchDesktopWorkspace(command.id, command.retireOnNavigation);
    const modules = await loadedModules();
    if (command.kind === "watch-main-conversation") return watchMain(modules, command.id);
    if (command.kind === "context") return readContext(modules);
    const scope = appScope();
    const account = desktopAccount(modules, scope);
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
        case "local-project-memberships": {
            const memberships = await readLocalMemberships(
                nativeServices(modules).appServices,
                () => executionDataHome(modules, command.hostId),
                command.threadIds,
            );
            const current = appScope();
            assertDesktopAccount(
                command,
                desktopAccount(modules, current),
                () => current === scope,
            );
            return memberships;
        }
        case "side-chat-links":
            return sideChatLinks(modules, scope, command.hostId);
        case "data-home": {
            const home = await executionDataHome(modules, command.hostId);
            assertDesktopAccount(account, desktopAccount(modules, appScope()));
            return home;
        }
        case "move":
            return moveSection(command, modules, scope);
        case "new":
            return openComposer(command, modules, scope);
        default:
            return navigate(command);
    }
}
