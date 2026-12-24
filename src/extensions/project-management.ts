import { errorText } from "../error-text.js";
import { projectIssue } from "../i18n/wire/project.js";
import { serviceHostIssue } from "../i18n/wire/serviceHost.js";
import { serialQueue } from "../runtime/requests.js";
import { hostPath } from "./desktop/host-path.js";
import { normalizedPath } from "./project-identity.js";
import {
    type ManagedProject,
    type ManagedProjects,
    type NativeProjectCapabilities,
    type NativeProjectCatalog,
    type NativeProjectValue,
    type ProjectBinding,
    type ProjectChange,
    type ProjectIntent,
    type ProjectJournal,
    type ProjectRemovalPreview,
    type ProjectSubmission,
    type ProjectValue,
    type ProjectWriteAction,
    projectWriteActions,
} from "./project-management-types.js";
import type { createProjectRegistries } from "./project-registry.js";

export interface ProjectHost {
    id: string;
    label: string;
    local: boolean;
    connected: boolean;
    complete: boolean;
    writable: boolean;
    acceptsNativeHost(hostId: string): boolean;
    nativeHostAvailable?(hostId: string): boolean;
    key(projectId: string): string;
    projects: ProjectValue[];
}

interface ProjectPorts extends ReturnType<typeof createProjectRegistries> {
    enabled(): boolean;
    scope(): Promise<string>;
    hosts(): ProjectHost[];
    load(scope: string): Promise<ProjectJournal>;
    store(scope: string, journal: ProjectJournal): Promise<void>;
    usage(hostId: string, id: string): Promise<Pick<ProjectRemovalPreview, "active" | "archived">>;
    changed(): void;
}

interface RemovalConsent extends ProjectRemovalPreview {
    scope: string;
    revision: string;
}

function isProjectWrite(action: ProjectIntent["action"]): action is ProjectWriteAction {
    return action !== "link" && action !== "mirror";
}

function projectError(message: string, name = "ProjectConflict") {
    return Object.assign(new Error(message), { name });
}

function isProjectConflict(error: unknown, intent: ProjectIntent) {
    if (!(error instanceof Error)) return false;
    return (
        error.name === "ProjectConflict" ||
        (error.name === "ProjectConsentCancelled" && intent.action !== "mirror")
    );
}

function sameRoots(left: string[], right: string[]) {
    return (
        left.length === right.length &&
        left.every((root, index) => normalizedPath(root) === normalizedPath(right[index] ?? ""))
    );
}

function matchesProject(actual: ProjectChange | null, expected: ProjectChange | null) {
    if (!actual || !expected) return actual === expected;
    return actual.name === expected.name && sameRoots(actual.roots, expected.roots);
}

function sameProject(actual: ProjectValue | null, expected: ProjectValue | null) {
    return actual?.id === expected?.id && matchesProject(actual, expected);
}

function sameNativeIdentity(actual: NativeProjectValue, expected: NativeProjectValue) {
    return actual.id === expected.id && actual.hostId === expected.hostId;
}

function sameNative(actual: NativeProjectValue | null, expected: NativeProjectValue | null) {
    return actual?.hostId === expected?.hostId && sameProject(actual, expected);
}

function revisionOf(project: ProjectValue, native: NativeProjectValue | null) {
    return JSON.stringify([project.id, project.name, project.roots, native]);
}

function findCandidates(host: ProjectHost, project: ProjectValue, native: NativeProjectValue[]) {
    const eligible = native.filter((entry) => host.acceptsNativeHost(entry.hostId));
    const direct = eligible.filter((entry) => entry.id === project.id);
    if (direct.length) return direct;
    return eligible.filter((entry) =>
        host.local
            ? sameRoots(entry.roots, project.roots)
            : project.roots.some((root) => sameRoots(entry.roots, [root])),
    );
}

function findNative(native: NativeProjectValue[], identity: NativeProjectValue | undefined | null) {
    return identity ? native.find((entry) => sameNativeIdentity(entry, identity)) : undefined;
}

function uniqueProject<Project extends ProjectValue>([match, duplicate]: Project[], error: string) {
    if (duplicate) throw projectError(error);
    return match ?? null;
}

function usableBinding(host: ProjectHost, bindings: ProjectBinding[], key: string) {
    const associated = bindings.filter(
        ({ key: id, native }) => id === key && host.acceptsNativeHost(native.hostId),
    );
    return (
        associated.find(({ native }) => native.hostId === host.id) ??
        associated.find(({ native }) => host.nativeHostAvailable?.(native.hostId))
    );
}

function ownedEntry(journal: ProjectJournal, key: string, native: NativeProjectValue) {
    return journal.bindings.some(
        (binding) => binding.key !== key && sameNativeIdentity(binding.native, native),
    );
}

function writableHost({ connected, complete, writable }: ProjectHost) {
    return connected && complete && writable;
}

function itemActions(
    host: ProjectHost,
    ready: boolean,
    project: ProjectValue,
    native: ManagedProject["native"],
    capabilities: NativeProjectCapabilities | undefined,
    supported: ReadonlySet<ProjectWriteAction>,
): ManagedProject["actions"] {
    if (!ready) return [];
    if (native === "pending") return ["continue"];
    if (native !== "linked")
        return !host.local && project.roots.length && capabilities?.canCreate ? ["link"] : [];
    return projectWriteActions.filter((action): action is Exclude<ProjectWriteAction, "create"> => {
        if (action === "create" || !supported.has(action)) return false;
        if (action === "remove") return capabilities?.canRemove === true;
        return (
            capabilities?.canEdit === true &&
            (action === "rename" || host.local || project.roots.length === 1)
        );
    });
}

function nativeStatus(pending: boolean, linked: boolean, candidates: number) {
    if (pending) return "pending";
    if (linked) return "linked";
    return candidates > 1 ? "ambiguous" : "unlinked";
}

function catalogFields(id: string, hostId: string, { name, roots }: ProjectChange) {
    return { id, hostId, name, roots };
}

function itemFor(
    host: ProjectHost,
    project: ProjectValue,
    journal: ProjectJournal,
    catalog: NativeProjectCatalog | null,
    supported: ReadonlySet<ProjectWriteAction>,
): ManagedProject {
    const id = host.key(project.id);
    const binding = usableBinding(host, journal.bindings, id);
    const intent = journal.intents.find(
        (entry) =>
            !entry.done &&
            (entry.key === id ||
                (entry.hostId === host.id && entry.targetBefore?.id === project.id)),
    );
    const native = catalog?.entries ?? [];
    const candidates = findCandidates(host, project, native);
    const entry =
        findNative(native, binding?.native) ??
        (host.local && candidates.length === 1 ? candidates[0] : null);
    const occupied = candidates.some((candidate) => ownedEntry(journal, id, candidate));
    const ready = host.connected && host.complete && catalog !== null && !occupied;
    const capabilities = catalog?.capabilities.get(entry?.hostId ?? host.id);
    const state = nativeStatus(Boolean(intent), Boolean(entry), candidates.length);
    const actions = itemActions(host, ready, project, state, capabilities, supported);
    return {
        ...catalogFields(id, host.id, project),
        revision: revisionOf(project, entry || null),
        actions,
        native: state,
        ...(candidates.length > 1 && {
            candidates: candidates.map(({ id, name, roots }) => ({
                id,
                name,
                path: roots.join("、"),
                roots,
            })),
        }),
        ...(intent && { operationId: intent.id, message: projectIssue.sync }),
        ...(!intent && !host.writable && { message: projectIssue.source }),
        ...(occupied && { message: projectIssue.linked }),
    };
}

function pendingItems(journal: ProjectJournal, hosts: ProjectHost[], items: ManagedProject[]) {
    return journal.intents.flatMap((intent): ManagedProject[] => {
        if (intent.done || items.some((item) => item.operationId === intent.id)) return [];
        const host = hosts.find(
            (candidate) =>
                candidate.id === intent.hostId || candidate.acceptsNativeHost(intent.hostId),
        );
        if (!host) return [];
        const project = intent.targetBefore ?? intent.targetAfter ?? intent.after;
        if (!project) return [];
        return [
            {
                ...catalogFields(intent.key, host.id, project),
                revision: "",
                actions: host.connected ? ["continue"] : [],
                native: "pending",
                message: projectIssue.sync,
                operationId: intent.id,
            },
        ];
    });
}

function unresolvedBindings(
    journal: ProjectJournal,
    hosts: ProjectHost[],
    items: ManagedProject[],
    catalog: NativeProjectCatalog | null,
) {
    const represented = new Set(items.map(({ id }) => id));
    const entries = catalog?.entries ?? [];
    const unresolved: ManagedProject[] = [];
    for (const binding of journal.bindings) {
        if (represented.has(binding.key) || !findNative(entries, binding.native)) continue;
        const host = hosts.find((candidate) => candidate.key(binding.target.id) === binding.key);
        if (!host) continue;
        unresolved.push({
            ...catalogFields(binding.key, host.id, binding.target),
            revision: "",
            actions: [],
            native: "pending",
            message: projectIssue.retained,
        });
        represented.add(binding.key);
    }
    return unresolved;
}

function requireText(value: string | undefined, message: string) {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text || text.includes("\0")) throw projectError(message);
    return text;
}

function changeFor(input: ProjectSubmission, before: ProjectValue | null): ProjectChange | null {
    if (input.action === "remove") return null;
    const name =
        input.action === "rename" || !before
            ? requireText(input.name, projectIssue.name)
            : before.name;
    if (input.action !== "create" && input.action !== "changeDirectory" && before)
        return { name, roots: before.roots };
    const path = typeof input.path === "string" ? input.path : "";
    if (!path || path.includes("\0")) throw projectError(projectIssue.directory);
    const absolute = hostPath(path);
    if (!absolute) throw projectError(projectIssue.absolute);
    const roots = [absolute, ...(before?.roots.slice(1) ?? [])];
    if (new Set(roots.map(normalizedPath)).size !== roots.length)
        throw projectError(projectIssue.duplicate);
    return { name, roots };
}

function sameIntent(subject: ProjectIntent, other: ProjectIntent) {
    if (subject.key === other.key) return true;
    if (!subject.after || !other.after) return false;
    return subject.hostId === other.hostId && sameRoots(subject.after.roots, other.after.roots);
}

function intendedTargetId({ targetAfter, targetBefore, targetId }: ProjectIntent) {
    return targetAfter?.id ?? targetBefore?.id ?? targetId;
}

function tracksBinding(host: ProjectHost, binding: ProjectBinding) {
    return (
        host.connected &&
        host.complete &&
        host.acceptsNativeHost(binding.native.hostId) &&
        host.key(binding.target.id) === binding.key
    );
}

function needsNativeConsent(intent: ProjectIntent, previous: NativeProjectValue) {
    const desired = desiredNativeProject(intent);
    return desired !== null && !sameRoots(desired.roots, previous.roots);
}

function existingResult({ done, key }: ProjectIntent, retry: boolean) {
    if (done || retry) return done;
    return { state: "pending", message: projectIssue.pending, projectId: key } as const;
}

function selectedNative(
    host: ProjectHost,
    project: ProjectValue,
    candidates: NativeProjectValue[],
    nativeId: string | undefined,
) {
    const matches = findCandidates(host, project, candidates).filter(
        (entry) => entry.hostId === host.id || host.nativeHostAvailable?.(entry.hostId),
    );
    const selected = nativeId
        ? matches.find(({ id }) => id === nativeId)
        : matches.length === 1
          ? matches[0]
          : undefined;
    if (!selected && (nativeId || matches.length)) throw projectError(projectIssue.select);
    return selected ?? null;
}

export function desiredNativeProject(intent: ProjectIntent): ProjectChange | null {
    const { after, hostId, nativeBefore } = intent;
    if (!after || hostId === "local" || after.roots.length === 1) return after;
    const includesRoot = (value: string) =>
        after.roots.some((root) => normalizedPath(root) === normalizedPath(value));
    const root = nativeBefore?.roots.find(includesRoot) ?? after.roots[0];
    return root ? { name: after.name, roots: [root] } : null;
}

export function createProjectManagement(ports: ProjectPorts) {
    const serial = serialQueue();
    let observation: Promise<void> | undefined;
    const consents = new Map<string, RemovalConsent>();

    async function saveIntent(scope: string, journal: ProjectJournal, intent: ProjectIntent) {
        if (scope !== (await ports.scope())) throw projectError(serviceHostIssue.account);
        const intents = journal.intents.filter((entry) => entry.id !== intent.id);
        const next = {
            ...journal,
            revision: journal.revision + 1,
            intents: [
                ...intents.filter((entry) => entry.done).slice(-63),
                ...intents.filter((entry) => !entry.done),
                intent,
            ],
        };
        await ports.store(scope, next);
        return next;
    }

    async function settle(
        scope: string,
        journal: ProjectJournal,
        intent: ProjectIntent,
        host: ProjectHost,
        native: NativeProjectValue | null,
        target: ProjectValue | null,
    ) {
        const key = target ? host.key(target.id) : intent.key;
        const nativeHost = native?.hostId ?? intent.nativeBefore?.hostId;
        const bindings = journal.bindings.filter(
            (entry) =>
                entry.native.hostId !== nativeHost ||
                (entry.key !== key && entry.key !== intent.key),
        );
        if (!host.local && target && native) bindings.push({ key, target, native });
        const done = { state: "applied", projectId: key } as const;
        const completed = { ...intent, nativeAfter: native, targetAfter: target, done };
        await saveIntent(scope, { ...journal, bindings }, completed);
        return done;
    }

    async function supportedWrites(host: ProjectHost): Promise<Set<ProjectWriteAction>> {
        if (!writableHost(host)) return new Set();
        if (host.local) return new Set(projectWriteActions);
        const supported = await Promise.all(
            projectWriteActions.map(async (action) =>
                ports.target.supportsWrite(host.id, action).catch(() => false),
            ),
        );
        return new Set(projectWriteActions.filter((_, index) => supported[index]));
    }

    async function readCatalog(): Promise<ManagedProjects> {
        const enabled = ports.enabled();
        const hosts = ports.hosts();
        if (!enabled) return { enabled, hosts: [], items: [] };
        const scope = await ports.scope();
        const [journal, native, rows] = await Promise.all([
            ports.load(scope),
            ports.native.catalog().catch(() => null),
            Promise.all(hosts.map(async (host) => ({ host, writes: await supportedWrites(host) }))),
        ]);
        if (scope !== (await ports.scope())) throw projectError(serviceHostIssue.account);
        const items = rows.flatMap(({ host, writes }) =>
            host.projects.map((project) => itemFor(host, project, journal, native, writes)),
        );
        items.push(...pendingItems(journal, hosts, items));
        items.push(...unresolvedBindings(journal, hosts, items, native));
        return {
            enabled,
            hosts: rows.map(({ host, writes }) => ({
                id: host.id,
                label: host.label,
                canCreate:
                    writes.has("create") && native?.capabilities.get(host.id)?.canCreate === true,
                ...(!host.writable && { reason: projectIssue.source }),
                ...(!host.local &&
                    host.writable &&
                    writes.size !== projectWriteActions.length && {
                        reason: projectIssue.ssh,
                    }),
                ...(native === null && { reason: projectIssue.catalog }),
            })),
            items,
        };
    }

    function sourceFor(key: string | undefined, hostId?: string) {
        for (const host of ports.hosts()) {
            const project = host.projects.find((value) => host.key(value.id) === key);
            if (project && (!hostId || hostId === host.id)) return { host, project };
        }
        throw projectError(projectIssue.listChanged);
    }

    async function removalPreview(key: string, revision: string): Promise<ProjectRemovalPreview> {
        const scope = await ports.scope();
        const item = (await readCatalog()).items.find(({ id }) => id === key);
        if (!item?.actions.includes("remove") || item.revision !== revision)
            throw projectError(projectIssue.removeChanged);
        const { host, project } = sourceFor(key);
        const counts = await ports.usage(host.id, project.id);
        const token = crypto.randomUUID();
        consents.set(key, { scope, revision, token, ...counts });
        return { ...counts, token };
    }

    async function requireConsent(
        input: ProjectSubmission,
        scope: string,
        key: string,
        hostId: string,
        projectId: string,
    ) {
        const consent = consents.get(key);
        if (
            !consent ||
            consent.scope !== scope ||
            consent.revision !== input.revision ||
            consent.token !== input.token
        )
            throw projectError(projectIssue.confirm);
        consents.delete(key);
        const current = await ports.usage(hostId, projectId);
        if (current.active !== consent.active || current.archived !== consent.archived)
            throw projectError(projectIssue.counts);
    }

    async function prepareCreate(input: ProjectSubmission, catalog: NativeProjectCatalog) {
        const host = ports.hosts().find(({ id }) => id === input.hostId);
        if (!host || !writableHost(host)) throw projectError(projectIssue.host);
        if (!catalog.capabilities.get(host.id)?.canCreate) throw projectError(projectIssue.create);
        if (!host.local && !(await ports.target.supportsWrite(host.id, "create")))
            throw projectError(projectIssue.ssh);
        const after = changeFor(input, null);
        if (!after?.roots[0]) throw projectError(projectIssue.directory);
        await validateProjectDirectory(host, after, catalog.entries);
        return {
            id: input.operationId,
            action: "create" as const,
            hostId: host.id,
            key: `pending:${input.operationId}`,
            nativeBefore: null,
            targetBefore: null,
            after,
        };
    }

    async function prepareExisting(
        input: ProjectSubmission,
        action: Exclude<ProjectSubmission["action"], "create" | "continue">,
        journal: ProjectJournal,
        catalog: NativeProjectCatalog,
        scope: string,
    ): Promise<ProjectIntent> {
        const { host, project } = sourceFor(input.projectId, input.hostId);
        const item = itemFor(host, project, journal, catalog, await supportedWrites(host));
        if (!item.actions.includes(action) || item.revision !== input.revision)
            throw projectError(projectIssue.actions);
        const target = await ports.target.read(host.id, project.id);
        if (!sameProject(target, project)) throw projectError(projectIssue.target);
        const native = catalog.entries;
        const bound = findNative(native, usableBinding(host, journal.bindings, item.id)?.native);
        const after = changeFor(input, project);
        if (action === "changeDirectory" && after)
            await validateProjectDirectory(host, after, native, project);
        if (action === "remove") await requireConsent(input, scope, item.id, host.id, project.id);
        return {
            id: input.operationId,
            action,
            hostId: host.id,
            key: item.id,
            nativeBefore: bound ?? selectedNative(host, project, native, input.nativeId),
            targetBefore: project,
            after,
        };
    }

    async function validateProjectDirectory(
        host: ProjectHost,
        after: ProjectChange,
        native: NativeProjectValue[],
        previous?: ProjectValue,
    ) {
        const path = normalizedPath(after.roots[0] ?? "");
        if (previous && normalizedPath(previous.roots[0] ?? "") === path) return;
        await ports.target.validateDirectory(host.id, path);
        const targets = await ports.target.list(host.id);
        const linked = previous ? findCandidates(host, previous, native) : [];
        const usesPath = ({ roots }: ProjectValue) =>
            roots.some((root) => normalizedPath(root) === path);
        if (
            targets.some((entry) => entry.id !== previous?.id && usesPath(entry)) ||
            native.some(
                (entry) =>
                    host.acceptsNativeHost(entry.hostId) &&
                    !linked.some(({ id }) => id === entry.id) &&
                    usesPath(entry),
            )
        )
            throw projectError(previous ? projectIssue.another : projectIssue.useExisting);
    }

    async function observeNative(intent: ProjectIntent, desired: ProjectChange | null) {
        const native = (await ports.native.catalog()).entries;
        const previous = intent.nativeAfter ?? intent.nativeBefore;
        if (previous) return findNative(native, previous) ?? null;
        const matches = native.filter(
            ({ hostId, roots }) =>
                hostId === intent.hostId && desired && sameRoots(roots, desired.roots),
        );
        return uniqueProject(matches, projectIssue.nativeDuplicate);
    }

    async function confirmNative(intent: ProjectIntent) {
        const desired = desiredNativeProject(intent);
        const current = await observeNative(intent, desired);
        if (matchesProject(current, desired) && (intent.nativeBefore || intent.nativeAttempted))
            return current;
        if (!sameNative(current, intent.nativeBefore))
            throw projectError(projectIssue.nativeChanged);
        const receipt = await ports.native.write(intent);
        const observed = await observeNative({ ...intent, nativeAfter: receipt }, desired);
        if (desired && !receipt && sameNative(observed, intent.nativeBefore))
            throw projectError(projectIssue.consent, "ProjectConsentCancelled");
        if (!matchesProject(observed, desired)) throw new Error(projectIssue.nativePending);
        return observed;
    }

    async function observeTarget(host: ProjectHost, intent: ProjectIntent) {
        const id = intendedTargetId(intent);
        if (id) return ports.target.read(host.id, id);
        if (!host.local || !intent.after) return null;
        const listed = await ports.target.list(host.id);
        const matches = listed.filter((project) => matchesProject(project, intent.after));
        return uniqueProject(matches, projectIssue.hostDuplicate);
    }

    async function confirmTarget(host: ProjectHost, intent: ProjectIntent) {
        const actual = await observeTarget(host, intent);
        if (matchesProject(actual, intent.after)) return actual;
        if (host.local || !isProjectWrite(intent.action))
            throw new Error(projectIssue.targetPending);
        if (!sameProject(actual, intent.targetBefore)) throw projectError(projectIssue.concurrent);
        const sent = await ports.target.write(host.id, intent);
        const read = await observeTarget(host, { ...intent, targetAfter: sent });
        if (!matchesProject(read, intent.after)) throw new Error(projectIssue.targetPending);
        return read;
    }

    function intentHost(intent: ProjectIntent, allowReadOnly = false) {
        const id = intendedTargetId(intent);
        const nativeOnly = allowReadOnly || !isProjectWrite(intent.action);
        return ports
            .hosts()
            .find(
                (host) =>
                    host.connected &&
                    host.complete &&
                    (host.writable || nativeOnly) &&
                    (host.id === intent.hostId || (id && host.key(id) === intent.key)),
            );
    }

    async function assertTargetExpectation(host: ProjectHost, intent: ProjectIntent) {
        const actual = await observeTarget(host, intent);
        const intended = isProjectWrite(intent.action) ? intent.after : intent.targetBefore;
        if (!sameProject(actual, intent.targetBefore) && !matchesProject(actual, intended))
            throw projectError(projectIssue.verify);
    }

    async function assertWriteSupport(host: ProjectHost, intent: ProjectIntent) {
        const action = intent.action;
        if (
            !host.local &&
            isProjectWrite(action) &&
            !(await ports.target.supportsWrite(host.id, action))
        )
            throw new Error(projectIssue.ssh);
    }

    async function apply(scope: string, journal: ProjectJournal, intent: ProjectIntent) {
        const host = intentHost(intent);
        if (!host) return { state: "pending", message: projectIssue.reconnect } as const;
        try {
            await assertWriteSupport(host, intent);
            await assertTargetExpectation(host, intent);
            journal = await saveIntent(scope, journal, { ...intent, nativeAttempted: true });
            const nativeAfter = await confirmNative(intent);
            intent = { ...intent, nativeAttempted: true, nativeAfter };
            journal = await saveIntent(scope, journal, intent);
            const targetAfter = await confirmTarget(host, intent);
            return await settle(scope, journal, intent, host, nativeAfter, targetAfter);
        } catch (error) {
            const conflict = isProjectConflict(error, intent);
            const result = {
                state: conflict ? ("conflict" as const) : ("pending" as const),
                message: errorText(error),
                projectId: intent.key,
            };
            if (conflict) await saveIntent(scope, journal, { ...intent, done: result });
            return result;
        } finally {
            ports.changed();
        }
    }

    async function verifyOutstanding(
        scope: string,
        journal: ProjectJournal,
        intent: ProjectIntent,
    ) {
        if (intent.done || !intent.nativeAttempted) return;
        const host = intentHost(intent, true);
        if (!host) return;
        if (!host.local && intent.action === "create" && !intent.targetAfter) return;
        const desired = desiredNativeProject(intent);
        const native = await observeNative(intent, desired);
        const actual = await observeTarget(host, intent);
        if (matchesProject(native, desired) && matchesProject(actual, intent.after)) {
            await settle(scope, journal, intent, host, native, actual);
        } else if (
            host.local &&
            intent.action === "remove" &&
            intent.nativeAfter === null &&
            sameNative(native, intent.nativeBefore) &&
            sameProject(actual, intent.targetBefore)
        ) {
            const done = { state: "conflict", message: projectIssue.undo } as const;
            await saveIntent(scope, journal, { ...intent, done });
        } else return;
        ports.changed();
    }

    async function submit(input: ProjectSubmission) {
        if (!ports.enabled()) throw projectError(projectIssue.disabled);
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(input.operationId))
            throw projectError(projectIssue.operation);
        const scope = await ports.scope();
        let journal = await ports.load(scope);
        const previous = journal.intents.find(({ id }) => id === input.operationId);
        if (previous)
            return (
                existingResult(previous, input.action === "continue") ??
                apply(scope, journal, previous)
            );
        if (input.action === "continue") throw projectError(projectIssue.changed);
        const native = await ports.native.catalog();
        const intent =
            input.action === "create"
                ? await prepareCreate(input, native)
                : await prepareExisting(input, input.action, journal, native, scope);
        if (journal.intents.some((entry) => !entry.done && sameIntent(entry, intent)))
            throw projectError(projectIssue.busy);
        journal = await saveIntent(scope, journal, intent);
        return apply(scope, journal, intent);
    }

    async function mirrorBinding(scope: string, journal: ProjectJournal, binding: ProjectBinding) {
        if (journal.intents.some((intent) => !intent.done && intent.key === binding.key)) return;
        const host = ports.hosts().find((entry) => tracksBinding(entry, binding));
        if (!host) return;
        const current = host.projects.find(({ id }) => id === binding.target.id);
        if (current && sameProject(current, binding.target)) return;
        const actual = await ports.target.read(host.id, binding.target.id);
        if (!sameProject(actual, current ?? null)) return;
        const native = findNative((await ports.native.catalog()).entries, binding.native) ?? null;
        if (!sameNative(native, binding.native)) return;
        const intent: ProjectIntent = {
            id: crypto.randomUUID(),
            key: binding.key,
            action: "mirror",
            hostId: host.id,
            nativeBefore: binding.native,
            targetBefore: actual,
            targetId: binding.target.id,
            after: actual,
        };
        const next = await saveIntent(scope, journal, intent);
        if (!needsNativeConsent(intent, binding.native)) await apply(scope, next, intent);
    }

    async function observe() {
        if (!ports.enabled()) return;
        const scope = await ports.scope();
        const { bindings, intents } = await ports.load(scope);
        for (const intent of intents.filter((entry) => !entry.done))
            await verifyOutstanding(scope, await ports.load(scope), intent);
        for (const binding of bindings)
            await mirrorBinding(scope, await ports.load(scope), binding);
    }

    return {
        readCatalog,
        removalPreview,
        submit: (input: ProjectSubmission) => serial(() => submit(input)),
        observe: () => {
            observation ??= serial(observe).finally(() => {
                observation = undefined;
            });
            return observation;
        },
    };
}
