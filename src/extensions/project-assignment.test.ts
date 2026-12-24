import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { serviceEditIssue } from "../i18n/wire/serviceEdit.js";
import { serviceHostIssue } from "../i18n/wire/serviceHost.js";
import { storageIssue } from "../i18n/wire/storage.js";
import { boardStorageChannels } from "../runtime/board/authority/storage.js";
import {
    createDesktopConnection,
    type DesktopConnection,
    encodeCardId,
    hostId,
    localHostId,
    type ThreadId,
} from "./desktop/connection.js";
import type { LocalMembership } from "./desktop/local-projects.js";
import { matchesLocalProjectRoot } from "./desktop/main.js";
import type { DesktopCommand } from "./desktop/world.js";
import { fixtureHost } from "./fixture-host.js";
import { type BoardLedger, emptyLedger, type LedgerReceipt } from "./ledger.js";
import { type BoardService, createBoardService } from "./service.js";
import { defaults } from "./settings.js";

const remote = hostId("remote-ssh-discovered:fixture");
assert.ok(remote);
const threadId = "00000000-0000-4000-8000-000000000001" as ThreadId;
const cwd = "/fixture/project";
const project = { id: "remote-project", name: "Fixture", roots: [{ path: cwd }] };
const nativeDraftId = "client-new-thread:00000000-0000-4000-8000-000000000002";

interface Packet {
    hostId: string;
    request: {
        id: string;
        method: string;
        params: {
            archived?: boolean;
            projectId?: string;
            threadId?: ThreadId;
            includedThreadIds?: ThreadId[];
        };
    };
}

function initialThread() {
    return {
        id: threadId,
        name: "Fixture",
        preview: "",
        cwd,
        projectId: null as string | null,
        updatedAt: 1,
        createdAt: 1,
        recencyAt: null,
        section: null,
        sectionEnteredAt: null,
        ephemeral: false,
        status: { type: "idle" },
        turns: [],
    };
}

function deferred<Value>() {
    let resolve!: (value: Value) => void;
    const promise = new Promise<Value>((complete) => {
        resolve = complete;
    });
    return { promise, resolve };
}

function transportFixture(
    open: (command: Extract<DesktopCommand, { kind: "new" }>) => Promise<unknown> = async () =>
        assert.fail("Assignment must not navigate"),
    localDraft?: {
        binding: Promise<ThreadId | null>;
        existingProject?: string;
        workingDirectory?: string;
        projectRoot?: string;
        membership?: () => LocalMembership | undefined;
    },
) {
    const thread = initialThread();
    const threadHost = localDraft ? localHostId : remote;
    thread.projectId = localDraft?.existingProject ?? null;
    thread.cwd = localDraft?.workingDirectory ?? cwd;
    const writes: string[] = [];
    const readIds: (ThreadId | undefined)[] = [];
    const membershipRequests: ThreadId[][] = [];
    let externallyArchived = false;
    let projectAtPreflight: string | undefined;
    let currentProject = project;
    let accountId = "account";
    const rootChecked = deferred<void>();
    const journal = fixtureHost();
    function readMemberships(ids: ThreadId[]) {
        membershipRequests.push(ids);
        if (!localDraft?.membership) return null;
        const membership = localDraft.membership();
        return membership ? { [threadId]: membership } : {};
    }
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId, remote] }),
        async sidebar(command) {
            if (command.kind === "data-home") return `/fixture/${command.hostId}`;
            if (command.kind === "new") return open(command);
            if (command.kind === "local-project-memberships") {
                assert.equal(command.hostId, localHostId);
                assert.equal(command.accountId, accountId);
                return readMemberships(command.threadIds);
            }
            if (command.kind === "local-project-root") {
                const matches = await matchesLocalProjectRoot(command.cwd, command.roots);
                rootChecked.resolve();
                return matches;
            }
            if (command.kind === "draft") {
                assert.equal(command.draftId, nativeDraftId);
                assert.ok(localDraft);
                return localDraft.binding;
            }
            if (command.kind === "side-chat-links") return { kind: "available", links: [] };
            assert.equal(command.kind, "context");
            return { accountId, userId: "user", sections: [] };
        },
        async send(payload) {
            const packet = payload as Packet;
            const { method, params } = packet.request;
            if (method === "thread/read") readIds.push(params.threadId);
            if (
                method === "thread/list" &&
                params.includedThreadIds?.includes(threadId) &&
                projectAtPreflight
            )
                thread.projectId = projectAtPreflight;
            const message =
                method === "thread/metadata/update"
                    ? update(packet.hostId, params.projectId)
                    : {
                          result:
                              method.startsWith("fs/") || method === "command/exec"
                                  ? journal.files(method, params)
                                  : read(packet.hostId, method, params.archived),
                      };
            desktop.receive({
                type: "mcp-response",
                hostId: packet.hostId,
                message: { id: packet.request.id, ...message },
            });
        },
    });
    function update(host: string, id: string | undefined) {
        assert.equal(host, threadHost);
        if (!id) return assert.fail("Missing project ID");
        writes.push(id);
        thread.projectId = id;
        return { error: { message: "project write committed but acknowledgment lost" } };
    }
    function read(host: string, method: string, archived: boolean | undefined) {
        const page = (data: unknown[]) => ({ data, nextCursor: null });
        switch (method) {
            case "thread/list":
                return page(
                    host === threadHost && Boolean(archived) === externallyArchived
                        ? [structuredClone(thread)]
                        : [],
                );
            case "thread/loaded/list":
                return page([]);
            case "project/list":
                return page([
                    host === remote
                        ? currentProject
                        : {
                              ...project,
                              id: "local-project",
                              roots: [{ path: localDraft?.projectRoot ?? cwd }],
                          },
                ]);
            case "thread/read":
                assert.equal(host, threadHost);
                return { thread: structuredClone(thread) };
            case "thread/turns/list":
                return localDraft
                    ? page([
                          {
                              id: "first-turn",
                              status: "completed",
                              items: [{ id: "user", type: "userMessage" }],
                          },
                      ])
                    : page([]);
            default:
                return assert.fail(`Unexpected fixture call ${method}`);
        }
    }
    return {
        desktop,
        writes,
        readIds,
        membershipRequests,
        rootChecked: rootChecked.promise,
        setAccount(id: string) {
            accountId = id;
        },
        archiveExternally() {
            externallyArchived = true;
        },
        assignExternallyDuringPreflight(id: string) {
            projectAtPreflight = id;
        },
        replaceProjectRoot(path: string) {
            currentProject = { ...project, roots: [{ path }] };
        },
    };
}

function assignmentFixture(
    { desktop, writes, readIds } = transportFixture(),
    ledger?: Pick<Parameters<typeof createBoardService>[1], "loadLedger" | "writeLedger">,
) {
    const service = createBoardService(desktop, {
        load: async () => ({ records: {}, legacyCachedCards: [] }),
        loadLedger: async () => emptyLedger(),
        writeLedger: async () => assert.fail("Assignment must not change archive data"),
        settleLedger: async () => assert.fail("Assignment must not settle an archive"),
        ...ledger,
        settings: async () => defaults,
        closePage: () => assert.fail("The board must stay open"),
        authority: () => {},
        updateStatus: async () => assert.fail("Assignment must not update the board"),
        proof: () => {},
    });
    return { service, writes, readIds };
}

async function sharedServices(
    context: import("node:test").TestContext,
    onOpen?: () => Promise<void>,
) {
    const directory = await mkdtemp(join(tmpdir(), "board-shared-ledger-"));
    context.after(() => rm(directory, { recursive: true, force: true }));
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", original));
    const opened: string[] = [];
    const open = async (surface: "desktop" | "official") => {
        const channel = boardStorageChannels(directory, surface).get("codex-enhancer:board-ledger");
        assert.ok(channel);
        const transport = transportFixture(async (command) => {
            opened.push(command.projectId ?? "");
            await onOpen?.();
            return "composer";
        });
        const { service } = assignmentFixture(transport, {
            loadLedger: async (account) => channel(account) as BoardLedger,
            writeLedger: async (account, update) => channel(account, update) as LedgerReceipt,
        });
        await service.refresh();
        return service;
    };
    return { first: await open("desktop"), second: await open("official"), open, opened };
}

function sort(service: BoardService, state: string, version = 0) {
    return service.request("/api/column-sort", {
        state,
        version,
        field: "updated_at",
        direction: "asc",
    });
}

async function retryConflict(operation: () => Promise<unknown>) {
    try {
        await operation();
    } catch (error) {
        assert.ok(error instanceof Error);
        assert.equal(error.message, serviceEditIssue.ledger);
        await operation();
    }
}

test("two services retain different column sorts on disk after a stale writer retries", async (context) => {
    const { first, second, open } = await sharedServices(context);
    await sort(first, "review");
    await retryConflict(() => sort(second, "blocked"));
    const sorts = (await open("desktop")).snapshot().columnSorts;
    assert.deepEqual(
        ["review", "blocked"].map((state) => sorts[state]?.version),
        [1, 1],
    );
});

test("two services racing one column version have one winner and can write the next version", async (context) => {
    const { first, second, open } = await sharedServices(context);
    const attempts = await Promise.allSettled([sort(first, "review"), sort(second, "review")]);
    assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
    const loser = attempts[0]?.status === "rejected" ? first : second;
    await assert.rejects(sort(loser, "review"), { message: storageIssue.sort });
    await sort(loser, "review", 1);
    const state = "review";
    assert.equal((await open("official")).snapshot().columnSorts[state]?.version, 2);
});

test("draft registration and sorting from separate services survive reopen without duplicate navigation", async (context) => {
    const entered = deferred<void>();
    const release = deferred<void>();
    const { first, second, open, opened } = await sharedServices(context, async () => {
        entered.resolve();
        await release.promise;
    });
    const target = first.snapshot().projectCatalog.items.find(({ hostId }) => hostId === remote);
    assert.ok(target);
    const input = { projectId: target.id, operationId: crypto.randomUUID() };
    const opening = first.createBesideBoard(input, () => {});
    await entered.promise;
    const state = "review";
    try {
        await retryConflict(() => sort(second, state));
    } finally {
        release.resolve();
    }
    assert.equal((await opening).ok, true);
    const reopened = await open("official");
    assert.equal(reopened.snapshot().columnSorts[state]?.version, 1);
    assert.equal((await reopened.createBesideBoard(input, () => {})).ok, true);
    assert.deepEqual(opened, [project.id]);
});

test("project assignment verifies a lost native acknowledgment and rejects the wrong host", async () => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    try {
        const { service, writes } = assignmentFixture();
        await service.refresh();
        const confirmation = assignmentRequest(service);
        const assign = (projectId: string) =>
            service.request("/api/project/assign", { ...confirmation, projectId });
        await assert.rejects(assign("local-project"), {
            message: serviceHostIssue.projectMismatch,
        });
        assert.deepEqual(writes, []);
        assert.deepEqual(await assign(confirmation.projectId), { ok: true });
        assert.deepEqual(await assign(confirmation.projectId), { ok: true });
        assert.deepEqual(writes, [project.id]);
        const card = service.snapshot().sessions.find(({ id }) => id === confirmation.id);
        assert.equal(card?.projectId, confirmation.projectId);
        assert.equal(card?.projectAssignmentRevision, undefined);
    } finally {
        Reflect.set(globalThis, "window", original);
    }
});

test("project assignment rechecks activity before sending a native write", async (context) => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", original));
    const transport = transportFixture();
    const { service, writes } = assignmentFixture(transport);
    await service.refresh();
    const confirmation = assignmentRequest(service);
    transport.archiveExternally();
    await assert.rejects(service.request("/api/project/assign", confirmation), {
        message: serviceEditIssue.archived,
    });
    assert.deepEqual(writes, []);
});

test("project assignment rejects a confirmation from a retired connection", async (context) => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", original));
    const transport = transportFixture();
    const { service, writes } = assignmentFixture(transport);
    await service.refresh();
    const previous = assignmentRequest(service);
    for (const state of ["disconnected", "connected"])
        transport.desktop.receive({
            type: "codex-app-server-connection-changed",
            hostId: remote,
            state,
        });
    await service.refresh();
    await assert.rejects(service.request("/api/project/assign", previous), {
        message: serviceEditIssue.confirmation,
    });
    assert.deepEqual(writes, []);
    assert.deepEqual(await service.request("/api/project/assign", assignmentRequest(service)), {
        ok: true,
    });
    assert.deepEqual(writes, [project.id]);
});

test("project assignment rejects a confirmation from a previous visit to the same account", async (context) => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", original));
    const transport = transportFixture();
    const { service, writes } = assignmentFixture(transport);
    await service.refresh();
    const previous = assignmentRequest(service);
    for (const account of ["other-account", "account"]) {
        transport.setAccount(account);
        await service.refresh();
    }
    await assert.rejects(service.request("/api/project/assign", previous), {
        message: serviceEditIssue.confirmation,
    });
    assert.deepEqual(writes, []);
    assert.deepEqual(await service.request("/api/project/assign", assignmentRequest(service)), {
        ok: true,
    });
    assert.deepEqual(writes, [project.id]);
});

for (const [name, change, error] of [
    [
        "a concurrent project assignment",
        (host: ReturnType<typeof transportFixture>) =>
            host.assignExternallyDuringPreflight("other-project"),
        { message: serviceEditIssue.assignment },
    ],
    [
        "a changed project root",
        (host: ReturnType<typeof transportFixture>) => host.replaceProjectRoot("/somewhere/else"),
        { message: serviceHostIssue.projectMismatch },
    ],
] as const) {
    test(`project assignment preserves ${name} after confirmation`, async (context) => {
        const original = Reflect.get(globalThis, "window");
        Reflect.set(globalThis, "window", globalThis);
        context.after(() => Reflect.set(globalThis, "window", original));
        const host = transportFixture();
        const { service, writes } = assignmentFixture(host);
        await service.refresh();
        const request = assignmentRequest(service);
        change(host);
        await assert.rejects(service.request("/api/project/assign", request), error);
        assert.deepEqual(writes, []);
        await service.refresh();
        const refreshed = service.snapshot().sessions.find(({ id }) => id === request.id);
        assert.ok(refreshed);
        assert.equal(refreshed.projectAssignmentRevision, undefined);
    });
}

function assignmentRequest(service: BoardService) {
    const { sessions, projectCatalog } = service.snapshot();
    assert(remote);
    const id = encodeCardId(remote, threadId);
    const card = sessions.find((row) => row.id === id);
    const project = projectCatalog.items.find(({ hostId }) => hostId === remote);
    assert(card?.projectAssignmentRevision && project);
    return {
        id,
        projectId: project.id,
        confirmed: true,
        revision: card.projectAssignmentRevision,
    };
}

function nativeProjectFixture(context: import("node:test").TestContext, existingProject?: string) {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => Reflect.set(globalThis, "window", original));
    let current: LocalMembership | Error | undefined;
    let duringRead: (() => void) | undefined;
    const binding = deferred<ThreadId | null>();
    const transport = transportFixture(async () => ({ draftId: nativeDraftId }), {
        binding: binding.promise,
        ...(existingProject && { existingProject }),
        membership() {
            duringRead?.();
            if (current instanceof Error) throw current;
            return current;
        },
    });
    const { service } = assignmentFixture(transport);
    return {
        ...transport,
        service,
        bind: () => binding.resolve(threadId),
        set(value: typeof current, onRead?: () => void) {
            current = value;
            duringRead = onRead;
        },
        async card() {
            await service.refresh();
            const found = service.snapshot().sessions.find((row) => row.id === threadId);
            assert.ok(found);
            return found;
        },
    };
}

const localAssignment = { kind: "project", projectId: "local-project" } as const;

test("manual confirmation cannot write after archival during the native project lookup", async (t) => {
    const fixture = nativeProjectFixture(t);
    const { id, projectAssignmentRevision: revision } = await fixture.card();
    fixture.set(undefined, fixture.archiveExternally);
    const input = { id, revision, confirmed: true, projectId: localAssignment.projectId };
    await assert.rejects(fixture.service.request("/api/project/assign", input), {
        message: serviceEditIssue.archived,
    });
    assert.deepEqual(fixture.writes, []);
});

test("draft repair cannot write after archival during the native project lookup", async (t) => {
    const fixture = nativeProjectFixture(t);
    await fixture.card();
    await fixture.service.createBesideBoard({ projectId: localAssignment.projectId }, () => {});
    fixture.set(localAssignment, fixture.archiveExternally);
    fixture.bind();
    await setImmediate();
    assert.deepEqual(fixture.membershipRequests.slice(0, 2), [[threadId], [threadId]]);
    assert.deepEqual(fixture.writes, []);
});

test("native assignments display on live and archived cards without changing host metadata", async (t) => {
    const fixture = nativeProjectFixture(t);
    fixture.set(localAssignment);
    const active = await fixture.card();
    assert.equal(active.projectId, localAssignment.projectId);
    assert.equal(active.projectAssignmentRevision, undefined);
    assert.equal(active.projectIssue, undefined);
    assert.deepEqual(fixture.membershipRequests, [[threadId]]);
    fixture.archiveExternally();
    const archived = await fixture.card();
    assert.equal(archived.archived, true);
    assert.equal(archived.projectId, localAssignment.projectId);
    assert.deepEqual(fixture.writes, []);
});

test("native project evidence is scoped to the account visit and a successful catalog read", async (t) => {
    const fixture = nativeProjectFixture(t);
    fixture.set(localAssignment);
    assert.equal((await fixture.card()).projectId, localAssignment.projectId);
    fixture.set(new Error("temporary failure"));
    const retained = await fixture.card();
    assert.equal(retained.projectId, localAssignment.projectId);
    assert.ok(retained.projectIssue);
    fixture.setAccount("other");
    const other = await fixture.card();
    assert.equal(other.projectId, null);
    assert.ok(other.projectIssue);
    fixture.set({ kind: "project", projectId: "deleted" });
    const unknown = await fixture.card();
    assert.equal(unknown.projectId, null);
    assert.ok(unknown.projectIssue);
    assert.equal(unknown.projectAssignmentRevision, undefined);
    fixture.set({ kind: "projectless" });
    const empty = await fixture.card();
    assert.equal(empty.projectId, null);
    assert.equal(empty.projectIssue, undefined);
    assert.deepEqual(fixture.writes, []);
});

test("host assignment wins and skips native lookups", async (t) => {
    const fixture = nativeProjectFixture(t, "existing");
    fixture.set(localAssignment);
    assert.equal((await fixture.card()).projectId, "existing");
    assert.deepEqual(fixture.membershipRequests, []);
    assert.deepEqual(fixture.writes, []);
});

test("manual assignment rechecks the native selection after confirmation", async (t) => {
    const fixture = nativeProjectFixture(t);
    const { id, projectAssignmentRevision: revision } = await fixture.card();
    assert.ok(revision);
    fixture.set({ kind: "project", projectId: "another" });
    const input = { id, revision, confirmed: true, projectId: localAssignment.projectId };
    await assert.rejects(fixture.service.request("/api/project/assign", input), {
        message: serviceEditIssue.assignment,
    });
    assert.deepEqual(fixture.writes, []);
});

test("an explicit projectless choice invalidates a previous manual assignment confirmation", async (t) => {
    const fixture = nativeProjectFixture(t);
    const { id, projectAssignmentRevision: revision } = await fixture.card();
    assert.ok(revision);
    fixture.set({ kind: "projectless" });
    const input = { id, revision, confirmed: true, projectId: localAssignment.projectId };
    await assert.rejects(fixture.service.request("/api/project/assign", input), {
        message: serviceEditIssue.confirmation,
    });
    assert.deepEqual(fixture.writes, []);
    const next = await fixture.card();
    assert.ok(next.projectAssignmentRevision);
    assert.notEqual(next.projectAssignmentRevision, revision);
    await fixture.service.request("/api/project/assign", {
        ...input,
        revision: next.projectAssignmentRevision,
    });
    assert.deepEqual(fixture.writes, [localAssignment.projectId]);
});

for (const [status, selection] of [
    ["matching", localAssignment],
    ["changed", { kind: "project", projectId: "changed" }],
    ["projectless", { kind: "projectless" }],
    ["unconfirmed", { kind: "unconfirmed" }],
    ["unavailable", new Error("temporary failure")],
] as const) {
    test(`draft repair rechecks native selection at first send (${status})`, async (t) => {
        const fixture = nativeProjectFixture(t);
        await fixture.card();
        await fixture.service.createBesideBoard({ projectId: localAssignment.projectId }, () => {});
        fixture.set(selection);
        fixture.bind();
        await setImmediate();
        assert.deepEqual(fixture.membershipRequests, [[threadId], [threadId]]);
        assert.deepEqual(
            fixture.writes,
            selection === localAssignment ? [localAssignment.projectId] : [],
        );
    });
}

test("local new sessions repair only the bound draft with no existing assignment", async (context) => {
    const directory = await mkdtemp(join(tmpdir(), "board-project-root-"));
    context.after(() => rm(directory, { recursive: true, force: true }));
    const actualRoot = join(directory, "Documents");
    const registeredRoot = join(directory, "文档");
    await mkdir(actualRoot);
    await symlink(actualRoot, registeredRoot, "dir");
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    try {
        const cases = [
            { bound: threadId, expected: ["local-project"] },
            { bound: null, expected: [] },
            { bound: threadId, existingProject: "already-assigned", expected: [] },
            { bound: threadId, projectDuringPreflight: "assigned-elsewhere", expected: [] },
            { bound: threadId, workingDirectory: "/another/project", expected: [] },
            {
                bound: threadId,
                workingDirectory: actualRoot,
                projectRoot: registeredRoot,
                expected: ["local-project"],
            },
        ];
        for (const {
            bound,
            expected,
            existingProject,
            workingDirectory,
            projectRoot,
            projectDuringPreflight,
        } of cases) {
            const binding = deferred<ThreadId | null>();
            let draftsShown = 0;
            const transport = transportFixture(
                async (command) => {
                    assert.equal(command.hostId, localHostId);
                    assert.equal(command.projectId, "local-project");
                    return { draftId: nativeDraftId };
                },
                {
                    binding: binding.promise,
                    ...(existingProject ? { existingProject } : {}),
                    ...(workingDirectory ? { workingDirectory } : {}),
                    ...(projectRoot ? { projectRoot } : {}),
                },
            );
            const { service, writes, readIds } = assignmentFixture(transport);
            await service.refresh();
            assert.deepEqual(
                await service.createBesideBoard({ projectId: "local-project" }, () => {
                    draftsShown++;
                }),
                { ok: true, registration: false },
            );
            assert.equal(draftsShown, 1);
            assert.deepEqual(writes, []);
            const readsBeforeBinding = readIds.length;
            if (projectDuringPreflight)
                transport.assignExternallyDuringPreflight(projectDuringPreflight);
            binding.resolve(bound);
            if (workingDirectory) await transport.rootChecked;
            await setImmediate();
            assert.deepEqual(writes, expected);
            if (bound) {
                assert.ok(readIds.length > readsBeforeBinding);
                assert.ok(readIds.slice(readsBeforeBinding).every((id) => id === bound));
            } else {
                assert.equal(readIds.length, readsBeforeBinding);
            }
        }
    } finally {
        Reflect.set(globalThis, "window", original);
    }
});

function draftFixture(beforeWrite?: (next: BoardLedger) => Promise<void>) {
    const gates = [deferred<string>(), deferred<string>()].map((outcome) => ({
        outcome,
        entered: deferred<void>(),
    }));
    const calls: string[] = [];
    const { desktop, writes } = transportFixture(async (command) => {
        assert.equal(command.hostId, remote);
        assert.equal(command.projectId, project.id);
        assert.deepEqual(command.roots, [cwd]);
        const gate = gates[calls.length];
        assert.ok(gate, "Unexpected duplicate navigation");
        calls.push(command.projectId);
        gate.entered.resolve();
        return gate.outcome.promise;
    });
    let ledger: BoardLedger = emptyLedger();
    const stages: string[] = [];
    let closeCount = 0;
    const service = createBoardService(desktop, {
        load: async () => ({ records: {}, legacyCachedCards: [] }),
        loadLedger: async () => ledger,
        async writeLedger(_account, { next }) {
            if (beforeWrite) await beforeWrite(next);
            ledger = next;
            const stage = ledger.pendingDrafts?.[0]?.stage;
            assert.ok(stage);
            stages.push(stage);
            return { committed: true, ledger };
        },
        settleLedger: async () => assert.fail("Draft navigation must not settle an archive"),
        settings: async () => defaults,
        closePage: () => {
            closeCount++;
        },
        authority: () => {},
        updateStatus: async () => assert.fail("New input page must not update the board"),
        proof: () => {},
    });
    return { service, desktop, stages, gates, calls, writes, closed: () => closeCount };
}

test("sort changes queued during draft registration preserve both records across a rejected retry", {
    timeout: 5000,
}, async (context) => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    context.after(() => {
        Reflect.set(globalThis, "window", original);
    });
    const entered = deferred<void>();
    const release = deferred<void>();
    const preference = { state: "review", field: "updated_at", direction: "asc" };
    const saved: [string | undefined, number | undefined][] = [];
    const { service, gates } = draftFixture(async ({ pendingDrafts, columnSorts }) => {
        saved.push([pendingDrafts?.[0]?.stage, columnSorts[preference.state]?.version]);
        if (saved.length !== 1) return;
        entered.resolve();
        await release.promise;
    });
    await service.refresh();
    const target = service.snapshot().projectCatalog.items.find(({ hostId }) => hostId === remote);
    assert.ok(target);
    const opening = service.request("/api/new", {
        projectId: target.id,
        operationId: crypto.randomUUID(),
    });
    await entered.promise;
    const sort = (version: number) =>
        service.request("/api/column-sort", { ...preference, version });
    const sorted = Promise.all([
        sort(0),
        assert.rejects(sort(0), { message: storageIssue.sort }),
        sort(1),
    ]);
    await setImmediate();
    assert.equal(saved.length, 1);
    release.resolve();
    await sorted;
    const [composer] = gates;
    assert.ok(composer);
    await composer.entered.promise;
    composer.outcome.resolve("composer");
    await opening;
    assert.deepEqual(saved, [
        ["starting", undefined],
        ["starting", 1],
        ["starting", 2],
        ["opened", 2],
    ]);
});

async function verifyOpenedDraftReplay(
    service: BoardService,
    desktop: DesktopConnection,
    projectId: string,
    operationId: string,
) {
    assert.ok(remote);
    const request = (hostId: string) =>
        service.request("/api/new", { projectId, operationId, hostId });
    assert.deepEqual(await request(remote), { ok: true, operationId });
    await assert.rejects(request(localHostId), { message: serviceHostIssue.connection });
    desktop.receive({
        type: "codex-app-server-connection-changed",
        hostId: remote,
        state: "disconnected",
    });
    await service.refresh();
    assert.equal(
        service.snapshot().projectCatalog.items.find(({ id }) => id === projectId)?.canCreate,
        false,
    );
    assert.deepEqual(await request(remote), { ok: true, operationId });
    await assert.rejects(request(localHostId), { message: serviceHostIssue.connection });
}

test("overlapping requests share one native draft open and can resume after registration", {
    timeout: 5000,
}, async () => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    try {
        const { service, desktop, stages, gates, calls, writes, closed } = draftFixture();
        const [registration, composer] = gates;
        assert.ok(registration && composer);
        await service.refresh();
        const target = service
            .snapshot()
            .projectCatalog.items.find(({ hostId }) => hostId === remote);
        assert.ok(target);
        const operationId = "00000000-0000-4000-8000-000000000025";
        const request = (projectId = target.id, hostId = remote) =>
            service.request("/api/new", { projectId, operationId, hostId });
        await assert.rejects(request(target.id, localHostId), {
            message: serviceHostIssue.connection,
        });
        assert.deepEqual(stages, []);
        const first = request();
        await registration.entered.promise;
        const duplicate = request();
        try {
            await assert.rejects(request("local-project", localHostId), {
                message: serviceEditIssue.reused,
            });
            await assert.rejects(request(target.id, localHostId), {
                message: serviceHostIssue.connection,
            });
            assert.deepEqual(calls, [project.id]);
            assert.deepEqual(stages, ["starting"]);
        } finally {
            registration.outcome.resolve("registration");
        }
        for (const outcome of await Promise.all([first, duplicate]))
            assert.deepEqual(outcome, { ok: true, registration: true, operationId });
        const registered = request();
        await composer.entered.promise;
        const retry = request();
        composer.outcome.resolve("composer");
        for (const outcome of await Promise.all([registered, retry]))
            assert.deepEqual(outcome, { ok: true, registration: false, operationId });
        await verifyOpenedDraftReplay(service, desktop, target.id, operationId);
        assert.deepEqual(calls, [project.id, project.id]);
        assert.deepEqual(stages, ["starting", "starting", "opened"]);
        assert.deepEqual(writes, []);
        assert.equal(closed(), 2);
    } finally {
        Reflect.set(globalThis, "window", original);
    }
});

test("a remote draft opens beside the board after native project registration", async () => {
    const original = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    try {
        const { service, stages, gates, writes, closed } = draftFixture();
        const [registration, composer] = gates;
        assert.ok(registration && composer);
        await service.refresh();
        const target = service
            .snapshot()
            .projectCatalog.items.find(({ hostId }) => hostId === remote);
        assert.ok(target);
        const operationId = "00000000-0000-4000-8000-000000000026";
        let draftsShown = 0;
        const request = () =>
            service.createBesideBoard({ projectId: target.id, operationId }, () => {
                draftsShown++;
            });

        registration.outcome.resolve("registration");
        assert.deepEqual(await request(), { ok: true, registration: true, operationId });
        assert.equal(closed(), 1);
        assert.equal(draftsShown, 0);

        composer.outcome.resolve("composer");
        assert.deepEqual(await request(), { ok: true, registration: false, operationId });
        assert.deepEqual(await request(), { ok: true, operationId });
        assert.equal(closed(), 1);
        assert.equal(draftsShown, 1);
        assert.deepEqual(stages, ["starting", "starting", "opened"]);
        assert.deepEqual(writes, []);
    } finally {
        Reflect.set(globalThis, "window", original);
    }
});
