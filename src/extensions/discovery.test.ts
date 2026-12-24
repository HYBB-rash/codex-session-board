import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { link, mkdir, mkdtemp, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { promisify } from "node:util";
import { activityIssue } from "../i18n/wire/activity.js";
import { archiveIssue } from "../i18n/wire/archive.js";
import { authorityIssue } from "../i18n/wire/authority.js";
import { cloudIssue } from "../i18n/wire/cloud.js";
import { nativeConnectionIssue, nativeConnectionWire } from "../i18n/wire/nativeConnection.js";
import { serviceArchiveIssue } from "../i18n/wire/serviceArchive.js";
import { serviceDetailWire } from "../i18n/wire/serviceDetail.js";
import { serviceEditIssue } from "../i18n/wire/serviceEdit.js";
import { serviceHistoryIssue } from "../i18n/wire/serviceHistory.js";
import { serviceHostIssue } from "../i18n/wire/serviceHost.js";
import { storageIssue } from "../i18n/wire/storage.js";
import { settleArchiveOperation } from "./archive.js";
import type { ArchiveOperation, ArchiveReply } from "./desktop/archive-operation.js";
import {
    createDesktopConnection,
    encodeCardId,
    type HostProject,
    hostId,
    localHostId,
    type SidebarContext,
    type SideChatLinks,
    type Thread,
    type ThreadId,
    type Turn,
} from "./desktop/connection.js";
import type { DesktopCommand, DesktopRequest } from "./desktop/world.js";
import { fixtureHost } from "./fixture-host.js";
import { type BoardLedger, emptyLedger } from "./ledger.js";
import type { CardRevision } from "./placement.js";
import type { ManagedProjects, ProjectJournal } from "./project-management-types.js";
import type { CardRecord } from "./records.js";
import { createBoardService } from "./service.js";
import { createTaskStore } from "./session-authority/task-store.js";
import { defaults, readSettings } from "./settings.js";

const remoteName = "remote-ssh-discovered:fixture";
const independentHost = "remote-ssh-discovered:independent";
const controlHost = "remote-control:fixture";
const wslHost = "remote-wsl:fixture";
const first = "00000000-0000-4000-8000-000000000011" as ThreadId;
const second = "00000000-0000-4000-8000-000000000012" as ThreadId;
const vscode = "00000000-0000-4000-8000-000000000015" as ThreadId;
const sideRunning = "00000000-0000-4000-8000-000000000016" as ThreadId;
const sideInput = "00000000-0000-4000-8000-000000000017" as ThreadId;
const sideApproval = "00000000-0000-4000-8000-000000000018" as ThreadId;
const independent = "00000000-0000-4000-8000-000000000019" as ThreadId;

function row(id: ThreadId, fields: Partial<Thread> = {}): Thread {
    return {
        id,
        name: "original",
        preview: "",
        cwd: "/fixture",
        projectId: null,
        updatedAt: 1,
        createdAt: 1,
        recencyAt: null,
        section: null,
        sectionEnteredAt: null,
        ephemeral: false,
        source: "vscode",
        status: { type: "notLoaded" },
        turns: [],
        ...fields,
    };
}

interface ListArgs {
    archived: boolean;
    cursor: string | null;
    limit: number;
    modelProviders: string[];
    sourceKinds: string[];
    threadId: ThreadId;
    includedThreadIds?: ThreadId[];
}

type ThreadList = { data: Thread[]; nextCursor: string | null };

interface NativeFixture {
    timelinePage?: (args: ListArgs) => { data: object[]; nextCursor: string | null };
    timeline?: (id: ThreadId) => object[];
    hosts: string[];
    accountId?: string;
    remoteHostNames?: SidebarContext["remoteHostNames"];
    sections?: SidebarContext["sections"];
    archive?: (id: ThreadId, host: string) => void | Promise<void>;
    confirmArchive?: (id: ThreadId) => Promise<boolean>;
    scheduled?: boolean;
    beforeLedgerWrite?: (ledger: BoardLedger) => Promise<void>;
    preserveBoardOnArchive?: Parameters<typeof createBoardService>[1]["preserveBoardOnArchive"];
    unarchive?: (id: ThreadId, host: string) => void | Promise<void>;
    move?: (command: Extract<DesktopCommand, { kind: "move" }>) => void;
    list(host: string, args: ListArgs): ThreadList | Promise<ThreadList>;
    loaded?: (host: string, args: ListArgs) => { data: ThreadId[]; nextCursor: string | null };
    sideChatLinks?: (host: string) => SideChatLinks;
    history?: (id: ThreadId, host: string) => Turn[];
    historyPage?: (
        args: ListArgs,
    ) =>
        | { data: Turn[]; nextCursor: string | null }
        | Promise<{ data: Turn[]; nextCursor: string | null }>;
    read?: (host: string, id: ThreadId) => Thread | Promise<Thread>;
    open?: (command: Extract<DesktopCommand, { kind: "open" }>) => void;
    closePage?: () => void;
    dataHome?: (host: string) => string;
    projects?: (host: string) => HostProject[];
    memberships?: (ids: ThreadId[]) => unknown;
    files?: (method: string, params: object, host: string) => Promise<object>;
}

async function fixtureArchive(
    native: NativeFixture,
    request: ArchiveOperation,
): Promise<ArchiveReply> {
    const { threadId: id, hostId } = request;
    if (request.action === "prepare") {
        if (request.active || native.scheduled) {
            if (!request.interactive) return { status: "rejected", message: "请在桌面确认" };
            if (!(await native.confirmArchive?.(id)))
                return { status: "rejected", message: "已取消归档" };
        }
        return {
            status: "approved",
            impact: { running: request.active, turn: null, tasks: [] },
        };
    }
    if (request.action === "read-undo") return { status: "pending" };
    if (request.action === "archive" && request.approved.running !== request.active)
        return { status: "rejected", message: "执行状态已变更" };
    const write = request.action === "archive" ? native.archive : native.unarchive;
    assert.ok(write);
    try {
        await write(id, hostId);
        return { status: "done" };
    } catch (error) {
        throw Object.assign(error as Error, { name: "NativeRequestRejected" });
    }
}

async function readFixture(native: NativeFixture, host: string, method: string, params: ListArgs) {
    switch (method) {
        case "thread/list":
            return native.list(host, params);
        case "thread/loaded/list":
            return native.loaded?.(host, params) ?? { data: [], nextCursor: null };
        case "thread/timeline/list":
            return (
                native.timelinePage?.(params) ?? {
                    data: native.timeline?.(params.threadId) ?? [],
                    nextCursor: null,
                }
            );
        case "thread/turns/list":
            return (
                native.historyPage?.(params) ?? {
                    data: native.history?.(params.threadId, host) ?? [],
                    nextCursor: null,
                }
            );
        case "thread/read":
            assert.ok(native.read);
            return { thread: await native.read(host, params.threadId) };
        case "project/list":
            return { data: native.projects?.(host) ?? [], nextCursor: null };
        default:
            if (native.files) return native.files(method, params, host);
            return assert.fail(method);
    }
}

function discoverySidebar(native: NativeFixture, command: DesktopRequest) {
    if (command.kind === "context")
        return {
            accountId: native.accountId ?? "account",
            userId: "user",
            sections: native.sections ?? [],
            ...(native.remoteHostNames ? { remoteHostNames: native.remoteHostNames } : {}),
        };
    if (command.kind === "data-home") return native.dataHome?.(command.hostId);
    if (command.kind === "local-project-memberships")
        return native.memberships?.(command.threadIds) ?? {};
    if (command.kind === "project-registry" && command.action === "list")
        return { entries: [], canCreate: true, canEdit: true, canRemove: true };
    if (command.kind === "side-chat-links")
        return native.sideChatLinks?.(command.hostId) ?? { kind: "available", links: [] };
    if (command.kind === "move" && native.move) return native.move(command);
    assert.equal(command.kind, "open");
    assert.ok(native.open);
    return native.open(command);
}

function fixture(testContext: TestContext, maxPages = 3) {
    const oldWindow = Reflect.get(globalThis, "window");
    Reflect.set(globalThis, "window", globalThis);
    testContext.after(() => Reflect.set(globalThis, "window", oldWindow));
    const records: Record<string, CardRecord> = {};
    const ledgers = new Map<string, BoardLedger>();
    const journals = new Map<string, ProjectJournal>();
    const proofs: { stage: string; detail: Record<string, unknown> }[] = [];
    const settings: typeof defaults = { ...defaults, maxPages, pageSize: 2, historyPerPoll: 20 };
    const journal = fixtureHost();
    const native: NativeFixture = {
        dataHome: (host) => `/fixture/${host}`,
        files: async (method, params) => journal.files(method, params),
        hosts: [localHostId],
        list: () => ({ data: [], nextCursor: null }),
    };
    const desktop = createDesktopConnection({
        nativeArchive: (request) => fixtureArchive(native, request),
        bootstrap: () => ({ catalogHostIds: native.hosts }),
        sidebar: async (command) => discoverySidebar(native, command),
        async send(payload) {
            const packet = payload as {
                hostId: string;
                request: { id: string; method: string; params: ListArgs };
            };
            const { id, method, params } = packet.request;
            try {
                const result = await readFixture(native, packet.hostId, method, params);
                desktop.receive({
                    type: "mcp-response",
                    hostId: packet.hostId,
                    message: { id, result },
                });
            } catch (error) {
                desktop.receive({
                    type: "mcp-response",
                    hostId: packet.hostId,
                    message: {
                        id,
                        error: {
                            message: (error as Error).message,
                            code: (error as { code?: number }).code,
                        },
                    },
                });
            }
        },
    });
    const service = createBoardService(desktop, {
        load: async () => ({ records, legacyCachedCards: [] }),
        loadLedger: async (account) => ledgers.get(account) ?? emptyLedger(),
        writeLedger: async (account, { next: ledger }) => {
            assert.ok(native.archive || native.move, "Discovery must not write the ledger");
            await native.beforeLedgerWrite?.(ledger);
            ledgers.set(account, ledger);
            return { committed: true, ledger };
        },
        settleLedger: async (account, settlement) => {
            const ledger = ledgers.get(account) ?? emptyLedger();
            const next = settleArchiveOperation(ledger, settlement);
            if (next !== ledger) ledgers.set(account, next);
        },
        async projectJournal(account, value) {
            if (value) {
                assert.equal(value.revision, (journals.get(account)?.revision ?? 0) + 1);
                journals.set(account, structuredClone(value));
                return null;
            }
            return structuredClone(
                journals.get(account) ?? {
                    revision: 0,
                    bindings: [],
                    intents: [],
                },
            );
        },
        settings: async () => ({ ...settings }),
        closePage: () => (native.closePage ?? (() => assert.ok(native.open)))(),
        preserveBoardOnArchive: (route, target) => native.preserveBoardOnArchive?.(route, target),
        authority: () => {},
        proof: (stage, detail) => proofs.push({ stage, detail }),
        updateStatus: async () => assert.fail("Discovery must not change release"),
    });
    return {
        native,
        service,
        desktop,
        records,
        ledgers,
        settings,
        proofs,
        hostRecord: journal.record,
    };
}

test("a missing card title differs from user text that matches the historical placeholder", async (t) => {
    const { native, service } = fixture(t);
    const label = "未命名会话";
    const threads = [
        row(first, { name: "" }),
        row(second, { name: label }),
        row(vscode, { name: "", preview: label }),
    ];
    native.list = (_host, { archived }) => ({ data: archived ? [] : threads, nextCursor: null });
    await service.refresh();
    const cards = new Map(service.snapshot().sessions.map((card) => [card.id, card]));
    for (const { id } of threads) assert.equal(cards.get(id)?.title, label);
    assert.equal(cards.get(first)?.titleMissing, true);
    assert.equal(cards.get(second)?.titleMissing, undefined);
    assert.equal(cards.get(vscode)?.titleMissing, undefined);
    assert.equal(cards.get(vscode)?.titleFromPreview, true);
});

test("one native lookup covers unassigned local rows without leaking across hosts or paths", async (t) => {
    const { native, service } = fixture(t);
    const project = { id: "target", name: "Selected", roots: [{ path: "/fixture" }] };
    native.hosts.push(remoteName);
    native.projects = () => [project];
    native.list = (host, { archived }) => {
        if (host !== localHostId) return { data: archived ? [] : [row(first)], nextCursor: null };
        const data = archived
            ? [row(independent), row(vscode, { projectId: "existing" })]
            : [row(first), row(second)];
        return { data, nextCursor: null };
    };
    const batches: ThreadId[][] = [];
    native.memberships = (ids) => {
        batches.push(ids);
        const membership = { kind: "project", projectId: project.id };
        return {
            [first]: membership,
            [independent]: membership,
            [second]: { kind: "projectless" },
        };
    };
    await service.refresh();
    const projects = new Map(service.snapshot().sessions.map((card) => [card.id, card.projectId]));
    assert.deepEqual(batches, [[first, second, independent]]);
    assert.equal(projects.get(first), project.id);
    assert.equal(projects.get(second), null);
    assert.equal(projects.get(vscode), "existing");
    assert.equal(projects.get(independent), project.id);
    assert.equal(projects.get(encodeCardId(remoteName, first)), null);
});

test("the desktop board can display its verified workspace while native thread discovery is pending", {
    timeout: 2000,
}, async (context) => {
    const { native, service, settings } = fixture(context);
    const accountScope = createHash("sha256")
        .update(JSON.stringify(["account", "user"]))
        .digest("hex");
    settings.cloudSessionScopes = [accountScope];
    const listing = deferred<ThreadList>();
    const started = deferred<void>();
    native.list = (_host, { archived }) => {
        if (archived) return { data: [], nextCursor: null };
        started.resolve();
        return listing.promise;
    };
    const visible: number[] = [];
    const stop = service.subscribe(({ sessions }) => visible.push(sessions.length));
    const refresh = service.refresh();
    try {
        await started.promise;
        const early = await service.desktopSnapshot();
        assert.equal(early.accountScope, accountScope);
        assert.deepEqual(early.sessions, []);
        assert.equal(service.cloudAccount()?.accountScope, accountScope);
        assert.deepEqual(visible, [0]);
        native.accountId = "another-account";
        await assert.rejects(service.desktopSnapshot(), { message: serviceHostIssue.account });
        native.accountId = "account";
        listing.resolve({ data: [row(first)], nextCursor: null });
        await assert.rejects(refresh, { message: serviceHostIssue.account });
        assert.equal(visible.at(-1), 0);
        await service.refresh();
        assert.equal(visible.at(-1), 1);

        native.accountId = "another-account";
        await assert.rejects(service.desktopSnapshot(), { message: serviceHostIssue.account });
        await service.refresh();
        assert.notEqual((await service.desktopSnapshot()).accountScope, accountScope);
        assert.equal(service.cloudAccount(), undefined);
    } finally {
        listing.resolve({ data: [], nextCursor: null });
        stop();
    }
});

type BoardView = ReturnType<ReturnType<typeof createBoardService>["snapshot"]>;

function availableCard(view: BoardView, id: string) {
    const cards = view.sessions.filter((card) => card.id === id);
    assert.equal(cards.length, 1, id);
    const [card] = cards;
    assert.ok(card?.canOpen);
    assert.equal(
        view.recoveringSessions.some((entry) => entry.id === id),
        false,
    );
    return card;
}

function unclassifiedCard(view: BoardView, id: string) {
    const card = availableCard(view, id);
    assert.equal(card.state, null);
    assert.equal(card.canDefer, false);
    return card;
}

function readOnlyCard(view: BoardView, id: string) {
    const card = availableCard(view, id);
    assert.equal(card.readOnly, true);
    assert.equal(card.canArchive, false);
    assert.equal(card.canDefer, false);
    return card;
}

async function verifyOpening(
    service: ReturnType<typeof createBoardService>,
    id: string,
    route: string,
) {
    const opened: string[] = [];
    await service.openBesideBoard(id, async (target) => {
        assert.equal(target.hostId, route);
        opened.push(encodeCardId(target.hostId, target.threadId));
    });
    assert.deepEqual(opened, [id]);
}

test("verified Remote Control and SSH routes expose one project and the same session when SSH disconnects", async (context) => {
    const { native, service, settings } = fixture(context);
    const shared = { id: "shared", name: "Shared", roots: [{ path: "/work/project" }] };
    const session = row(first, { projectId: shared.id });
    let openedHost: string | undefined;
    settings.projectManagement = true;
    native.hosts.push(remoteName, controlHost);
    native.dataHome = (host) => (host === localHostId ? "/fixture/local" : "/fixture/codex");
    native.projects = (host) => (host === "local" ? [] : [shared]);
    native.list = (host, { archived }) => ({
        data: host === "local" || archived ? [] : [session],
        nextCursor: null,
    });
    native.read = () => session;
    native.open = (command) => {
        openedHost = command.hostId;
    };

    await service.refresh();
    const [project] = service.snapshot().projectCatalog.items;
    const [card] = service.snapshot().sessions;
    assert.ok(project && card);
    assert.equal(service.snapshot().projectCatalog.items.length, 1);
    assert.equal(service.snapshot().sessions.length, 1);
    assert.equal(project.id, card.projectId);
    assert.equal(card.hostId, remoteName);
    assert.deepEqual(card.sessionLink, {
        url: `codex://threads/${first}?${new URLSearchParams({ hostId: remoteName })}`,
    });
    assert.equal(project.cached, false);
    assert.equal(project.canCreate, true);

    native.hosts = [localHostId, controlHost];
    await service.refresh();
    const unpaired = service.snapshot();
    assert.equal(unpaired.sessions.length, 1);
    readOnlyCard(unpaired, encodeCardId(controlHost, first));
    await assert.rejects(service.request("/api/archive-restore", { id: card.id }));
    const [controlProject] = service.snapshot().projectCatalog.items;
    assert.equal(controlProject?.id, project.id);
    assert.equal(controlProject?.cached, false);
    assert.equal(controlProject?.canCreate, false);
    assert.equal(
        ((await service.request("/api/projects")) as ManagedProjects).hosts.find(
            ({ id }) => id === controlHost,
        )?.canCreate,
        false,
    );
    await assert.rejects(service.request("/api/open", { id: card.id }));
    assert.equal(openedHost, undefined);
    await assert.rejects(service.openBesideBoard(card.id));
    native.hosts = [localHostId, remoteName, controlHost];
    await service.refresh();
    assert.equal((await service.openBesideBoard(card.id)).hostId, remoteName);
    assert.deepEqual(service.snapshot().sessions[0]?.sessionLink, card.sessionLink);

    native.projects = (host) => {
        if (host !== localHostId) throw new Error("project directory unavailable");
        return [];
    };
    await service.refresh();
    const [cached] = service.snapshot().projectCatalog.items;
    assert.equal(cached?.id, project.id);
    assert.equal(cached?.cached, true);
    assert.equal(cached?.canCreate, false);
    await assert.rejects(service.request("/api/new", { projectId: project.id }), {
        message: serviceEditIssue.cached,
    });
});

function deferred<Value>() {
    let resolve!: (value: Value) => void;
    const promise = new Promise<Value>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

function pauseRead(native: NativeFixture) {
    const started = deferred<void>();
    const reply = deferred<Thread>();
    native.read = () => {
        started.resolve();
        return reply.promise;
    };
    return { started: started.promise, release: () => reply.resolve(row(first)) };
}

const execute = promisify(execFile);

async function taskFixtureCommand(command: string[], cwd?: string) {
    if (command[3] === "enhancer-ledger-publication") {
        assert.ok(cwd);
        try {
            await execute("/bin/sh", command.slice(1), { cwd });
            return { exitCode: 0 };
        } catch (error) {
            return { exitCode: (error as { code: number }).code };
        }
    }
    if (command[0] === "/bin/sh" && command[4]) {
        await mkdir(command[4], { recursive: true });
        return { exitCode: 0 };
    }
    if (command[0] === "/bin/ln" && command[1] && command[2]) {
        assert.equal(dirname(command[1]), dirname(command[2]));
        try {
            await link(command[1], command[2]);
            return { exitCode: 0 };
        } catch {
            return { exitCode: 1 };
        }
    }
    assert.fail("Unexpected fixture command");
}

async function taskFilesFixture(testContext: TestContext, native: NativeFixture) {
    const directory = await mkdtemp(join(tmpdir(), "enhancer-task-records-"));
    testContext.after(() => rm(directory, { recursive: true, force: true }));
    native.files = async (method, params) => {
        const { path, command, cwd, dataBase64 } = params as {
            path?: string;
            command?: string[];
            cwd?: string;
            dataBase64?: string;
        };
        if (command) return taskFixtureCommand(command, cwd);
        if (method === "fs/watch" || method === "fs/unwatch") return {};
        assert.ok(path?.startsWith(`${directory}/`));
        assert.ok(path);
        if (method === "fs/readDirectory")
            return {
                entries: (await readdir(path, { withFileTypes: true })).map((entry) => ({
                    fileName: entry.name,
                    isFile: entry.isFile(),
                })),
            };
        if (method === "fs/readFile") return { dataBase64: await readFile(path, "base64") };
        if (method === "fs/writeFile" && dataBase64) await writeFile(path, dataBase64, "base64");
        else if (method === "fs/remove") await unlink(path);
        else assert.fail(method);
        return {};
    };
    native.dataHome = (host) => join(directory, host === independentHost ? "other" : "one");
    return directory;
}

test("the host ledger rejects a direct lifecycle write and accepts ordinary records", async (context) => {
    const { native, desktop } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    const store = createTaskStore(desktop);
    const identity = await desktop.context();
    desktop.knownHosts();
    const target = await store.target(desktop.capture(localHostId), "a".repeat(64), identity);
    const record: CardRecord = { note: "Keep", version: 1, inputVersion: 0 };
    await assert.rejects(store.write(target, first, { ...record, decision: "defer" }), {
        message: serviceEditIssue.transition,
    });
    await assert.rejects(store.write(target, first, { ...record, legacyPlacement: "review" }), {
        message: serviceEditIssue.transition,
    });
    assert.equal((await store.heads(target)).versions.size, 0);
    assert.deepEqual(await store.write(target, first, record), record);
    assert.deepEqual(await store.read(target, first, 1), record);
});

test("independent boards share host writes and isolate equal IDs on other hosts", async (testContext) => {
    const { native, service, settings } = fixture(testContext);
    const remoteBoard = fixture(testContext);
    const directory = await taskFilesFixture(testContext, native);
    await Promise.all(["one", "other"].map((name) => mkdir(join(directory, name))));
    native.hosts.push(independentHost);
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(first)],
        nextCursor: null,
    });
    native.history = (_id, host) => (host === independentHost ? [] : completedHistory());
    native.read = () => row(first);
    Object.assign(remoteBoard.native, native, { hosts: [remoteName] });
    settings.taskState = "host";
    remoteBoard.settings.taskState = "host";
    await Promise.all([service.refresh(), remoteBoard.service.refresh()]);
    const local = service.snapshot().sessions.find(({ hostId }) => hostId === localHostId);
    const [remote] = remoteBoard.service.snapshot().sessions;
    assert.ok(local && remote && !local.readOnly && !remote.readOnly);
    const edit = ({ id, version, inputVersion, sectionVersion }: typeof local, reason: string) => ({
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "defer" as const,
        note: reason,
        deferReason: reason,
    });
    const contested = await Promise.allSettled([
        service.update(edit(local, "local edit")),
        remoteBoard.service.update(edit(remote, "remote edit")),
    ]);
    assert.deepEqual(contested.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
    await Promise.all([service.refresh(), remoteBoard.service.refresh()]);
    const after = service.snapshot().sessions;
    const independent = after.find(({ hostId }) => hostId === independentHost);
    assert.equal(independent?.state, null);
    assert.equal(independent.canDefer, false);
    assert.equal(independent.note, "");
    assert.equal(independent?.version, 0);
    const updated = [
        ...after.filter(({ hostId }) => hostId !== independentHost),
        ...remoteBoard.service.snapshot().sessions,
    ];
    assert.equal(updated.length, 2);
    assert.ok(updated.every(({ state }) => state === "deferred"));
    assert.equal(updated[0]?.deferReason, updated[1]?.deferReason);
    remoteBoard.desktop.receive({
        type: "codex-app-server-connection-changed",
        hostId: remoteName,
        state: "disconnected",
    });
    await remoteBoard.service.refresh();
    const offline = remoteBoard.service
        .snapshot()
        .sessions.find(({ hostId }) => hostId === remoteName);
    assert.equal(offline, undefined);
    await assert.rejects(remoteBoard.service.update(edit(remote, "offline edit")), {
        message: serviceHostIssue.missing,
    });
    assert.equal(
        service.snapshot().sessions.find(({ hostId }) => hostId === "local")?.readOnly,
        false,
    );
});

test("local and SSH share one writable card only when both can read the same ledger", async (context) => {
    const { native, service, settings, desktop } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    const scope = createHash("sha256")
        .update(JSON.stringify(["account", "user"]))
        .digest("hex");
    for (const path of ["one", "other"]) {
        const ledger = join(directory, path, `enhancer-tasks-v2-${scope}`);
        await mkdir(ledger, { recursive: true });
        await writeFile(join(ledger, "identity"), crypto.randomUUID());
    }
    native.hosts = [remoteName, independentHost, localHostId];
    const thread = row(first, { status: { type: "idle" } });
    const onlyOnSsh = row(second, { status: { type: "idle" } });
    native.list = (host, { archived }) => ({
        data: archived ? [] : host === remoteName ? [thread, onlyOnSsh] : [thread],
        nextCursor: null,
    });
    native.history = () => [];
    native.read = (_host, id) => (id === second ? onlyOnSsh : thread);
    settings.taskState = "host";
    await service.refresh();
    const cards = () => service.snapshot().sessions.filter(({ threadId }) => threadId === first);
    assert.deepEqual(
        cards()
            .map(({ hostId }) => hostId)
            .sort(),
        [localHostId, independentHost],
    );
    const local = cards().find(({ hostId }) => hostId === localHostId);
    assert(local && !local.readOnly);
    const sshOnlyCard = service.snapshot().sessions.find(({ threadId }) => threadId === second);
    assert(sshOnlyCard && sshOnlyCard.hostId === remoteName && !sshOnlyCard.readOnly);
    const sshOnlyEdit = await service.update({
        id: sshOnlyCard.id,
        version: sshOnlyCard.version,
        inputVersion: sshOnlyCard.inputVersion,
        sectionVersion: sshOnlyCard.sectionVersion,
        intent: "save-note",
        note: "SSH directory only",
    });
    assert.equal(sshOnlyEdit.session.note, "SSH directory only");
    for (const path of ["one", "other"]) {
        assert(
            !(await readdir(join(directory, path, `enhancer-tasks-v2-${scope}`))).some((name) =>
                name.startsWith(".route-"),
            ),
        );
    }
    const { id, version, inputVersion, sectionVersion } = local;
    const { session } = await service.update({
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "save-note",
        note: "shared note",
    });
    assert.equal(session.note, "shared note");
    assert.equal(cards().find(({ hostId }) => hostId === independentHost)?.note, "");
    for (const state of ["disconnected", "connected"]) {
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
        await service.refresh();
        assert.deepEqual(
            cards()
                .map(({ hostId }) => hostId)
                .sort(),
            [localHostId, independentHost],
        );
    }
    const sshHost = hostId(remoteName);
    assert(sshHost);
    const turn: Turn = {
        id: "ssh-only-turn",
        status: "inProgress",
        itemsView: "summary",
        startedAt: Date.now() / 1000,
        items: [{ id: "ssh-only-input", type: "userMessage" }],
    };
    const runningThread = row(first, { status: { type: "active" } });
    const read = (host: string) => (host === remoteName ? runningThread : thread);
    native.read = read;
    native.list = (host, { archived }) => ({
        data: archived ? [] : [read(host)],
        nextCursor: null,
    });
    native.history = (_id, host) => (host === remoteName ? [turn] : []);
    service.notice(sshHost, first);
    await service.refresh();
    const running = cards().find(({ hostId }) => hostId === localHostId);
    assert.equal(running?.state, "in_progress");
    assert.equal(running.canArchive, true);
    assert.equal(running.canDefer, false);
});

test("an SSH edit can be replayed through a verified local owner without publishing another operation", async (context) => {
    const { native, service, settings, desktop } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    settings.taskState = "host";
    native.hosts = [remoteName];
    const thread = row(first, { status: { type: "idle" } });
    native.list = (_host, { archived }) => ({ data: archived ? [] : [thread], nextCursor: null });
    native.read = () => thread;
    const files = native.files;
    assert(files);
    const operations: string[] = [];
    native.files = async (method, params, host) => {
        const { path, dataBase64 } = params as { path?: string; dataBase64?: string };
        if (method === "fs/writeFile" && path?.includes("/.draft-") && dataBase64) {
            const text = Buffer.from(dataBase64, "base64").toString();
            if (text.startsWith("{")) {
                operations.push(JSON.parse(text).operation);
                if (operations.length === 1) throw new Error("unsent");
            }
        }
        return files(method, params, host);
    };
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert(card);
    const { id, version, inputVersion, sectionVersion } = card;
    const edit = {
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "save-note" as const,
        note: "original",
    };
    const send = () => service.request("/api/state", edit);
    await assert.rejects(send(), /unsent/);
    await Promise.all([send(), send()]);
    assert.equal(operations.length, 2);
    assert.equal(operations[0], operations[1]);
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    native.hosts.push(localHostId);
    await service.refresh();
    const replay = await service.update(edit);
    assert.equal(replay.session.id, first);
    assert.equal(replay.session.note, edit.note);
    await assert.rejects(service.update({ ...edit, note: "substitute" }), {
        message: authorityIssue.position,
    });
    await assert.rejects(service.update({ ...edit, version: 1 }), {
        message: serviceEditIssue.route,
    });
    assert.equal(operations.length, 2);
    const ledger = join(directory, "one", `enhancer-tasks-v2-${card.accountScope}`);
    assert.deepEqual((await readdir(ledger)).sort(), [`${first}.1.json`, "identity"]);
});

async function sshWindow(context: TestContext, shared: boolean) {
    const { native, service, desktop, settings, ledgers } = fixture(context);
    const root = await taskFilesFixture(context, native);
    settings.taskState = "host";
    native.hosts = shared ? [localHostId, remoteName] : [remoteName];
    const thread = row(first, { status: { type: "idle" } });
    native.list = (host, { archived }) => ({
        data: host === remoteName && !archived ? [thread] : [],
        nextCursor: null,
    });
    native.read = () => thread;
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert.ok(card && !card.readOnly);
    const { id, version, inputVersion, sectionVersion } = card;
    const save = () =>
        service.update({
            id,
            version,
            inputVersion,
            sectionVersion,
            intent: "save-note",
            note: "confirmed",
        });
    const directory = join(root, "one", `enhancer-tasks-v2-${card.accountScope}`);
    return { native, service, desktop, directory, id, save, ledgers };
}

test("SSH archive during route refresh explains how to retry and keeps diagnostics private", async (context) => {
    const { native, service, ledgers } = await sshWindow(context, false);
    const checking = deferred<void>();
    const resume = deferred<void>();
    context.after(() => resume.resolve());
    let writes = 0;
    native.archive = () => {
        writes++;
    };
    native.history = completedHistory;
    const list = native.list;
    native.list = async (host, args) => {
        if (host === remoteName && args.archived && !args.includedThreadIds) {
            checking.resolve();
            await resume.promise;
        }
        return list(host, writes ? { ...args, archived: !args.archived } : args);
    };
    const refresh = service.refresh();
    await checking.promise;
    const click = () => {
        const [card] = service.snapshot().sessions;
        assert.ok(card?.canArchive);
        return archiveClick(card);
    };
    const attempt = click();
    const submit = (args: typeof attempt) =>
        service.request("/api/archive", args) as Promise<{
            item: { status: string; message?: string };
        }>;
    const result = await submit(attempt);
    assert.equal(writes, 0);
    assert.equal(result.item.status, "rejected");
    assert.equal(result.item.message, archiveIssue.syncing);
    assert.ok(!("taskCheck" in result.item));
    const batch = [...ledgers.values()]
        .flatMap((ledger) => ledger.batches)
        .find(({ id }) => id === attempt.attemptId);
    assert.equal(batch?.items[0]?.taskCheck, "checking-route");
    const history = await service.request("/api/archive-batches");
    assert.doesNotMatch(JSON.stringify(history), /taskCheck/);
    resume.resolve();
    await refresh;
    assert.deepEqual(await submit(attempt), result);
    assert.equal(writes, 0);
    assert.equal((await submit(click())).item.status, "archived");
    assert.equal(writes, 1);
});

async function interruptedSshRestore(context: TestContext) {
    const { native, service, desktop, id, save } = await sshWindow(context, false);
    await save();
    native.hosts.push(controlHost);
    const thread = row(first, { status: { type: "idle" } });
    const writes: string[] = [];
    const applied = deferred<void>();
    const receipt = deferred<void>();
    context.after(() => receipt.resolve());
    let archived = false;
    native.list = (_host, args) => ({
        data: args.archived === archived ? [thread] : [],
        nextCursor: null,
    });
    native.archive = (_id, host) => {
        writes.push(`archive:${host}`);
        archived = true;
    };
    native.unarchive = async (_id, host) => {
        writes.push(`restore:${host}`);
        archived = false;
        applied.resolve();
        await receipt.promise;
    };
    const connect = (state: "disconnected" | "connected") => {
        for (const hostId of native.hosts)
            desktop.receive({ type: "codex-app-server-connection-changed", hostId, state });
    };
    native.history = completedHistory;
    await service.request("/api/refresh");
    const [card] = service.snapshot().sessions;
    assert.ok(card?.id === id && card.canArchive);
    assert.deepEqual(service.snapshot().recoveringSessions, []);
    await service.request("/api/archive", archiveClick(card));
    await service.refresh();
    const restore = () => service.request("/api/archive-restore", { id });
    const interrupted = assert.rejects(restore(), {
        message: nativeConnectionWire.offline(remoteName),
    });
    await applied.promise;
    connect("disconnected");
    await interrupted;
    return { service, native, card, restore, receipt, connect, writes };
}

function pauseActiveDirectory(context: TestContext, native: NativeFixture) {
    const reading = deferred<void>();
    const directory = deferred<void>();
    context.after(() => directory.resolve());
    const list = native.list;
    native.list = async (host, args) => {
        if (!args.archived) {
            reading.resolve();
            await directory.promise;
        }
        return list(host, args);
    };
    return { started: reading.promise, release: () => directory.resolve() };
}

for (const timing of ["before", "after"] as const) {
    test(`a stale SSH restore receipt ${timing} readback cannot unlock a Remote Control alias`, {
        timeout: 10000,
    }, async (context) => {
        const { native, service, card, restore, receipt, connect, writes } =
            await interruptedSshRestore(context);
        const offline = service.snapshot();
        assert.deepEqual(offline.sessions, []);
        assert.deepEqual(offline.recoveringSessions, []);
        assert.deepEqual(offline.archivedSessions, []);
        connect("connected");
        const directory = pauseActiveDirectory(context, native);
        const refresh = service.refresh();
        await directory.started;
        const deliver = async () => {
            receipt.resolve();
            await new Promise<void>((resolve) => setImmediate(resolve));
        };
        if (timing === "before") await deliver();
        const waiting = service.snapshot();
        assert.deepEqual(
            waiting.archivedSessions.map((item) => item.id),
            [],
        );
        assert.equal(
            waiting.sessions.some((item) => item.id === card.id),
            false,
        );
        assert.deepEqual(waiting.recoveringSessions, []);
        assert.ok(
            waiting.sessions.every((item) => item.readOnly && !item.canOpen && !item.canRestore),
        );
        await assert.rejects(service.request("/api/open", { id: card.id }));
        directory.release();
        await refresh;
        assert.deepEqual(await restore(), { restored: true });
        if (timing === "after") await deliver();
        const { sessions, recoveringSessions, archivedSessions } = service.snapshot();
        assert.deepEqual(
            sessions.map((item) => item.id),
            [card.id],
        );
        assert.deepEqual(recoveringSessions, []);
        assert.deepEqual(archivedSessions, []);
        const [restored] = sessions;
        assert.ok(restored?.canOpen && !restored.readOnly && !restored.archiveRestorePending);
        assert.equal(restored.note, "confirmed");
        assert.equal(restored.state, card.state);
        assert.deepEqual(writes, [`archive:${remoteName}`, `restore:${remoteName}`]);
    });
}

test("an SSH archive awaiting readback cannot become a native send target on reconnect", async (context) => {
    const { service, native, desktop, id } = await sshWindow(context, false);
    const route = hostId(remoteName);
    assert.ok(route);
    native.history = completedHistory;
    await service.request("/api/refresh");
    const [card] = service.snapshot().sessions;
    assert.ok(card?.canArchive && service.nativeSendTarget(route, first));
    let writes = 0;
    native.archive = () => {
        writes++;
        throw new Error("lost archive receipt");
    };
    await service.request("/api/archive", archiveClick(card));
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    await service.refresh();
    assert.ok(service.snapshot().sessions[0]?.archivePending);
    await assert.rejects(service.request("/api/open", { id }), {
        message: serviceEditIssue.archive,
    });
    assert.equal(service.nativeSendTarget(route, first)?.card.id, undefined);
    native.list = (_host, { archived }) => ({
        data: archived ? [row(first)] : [],
        nextCursor: null,
    });
    await service.refresh();
    assert.deepEqual(
        service.snapshot().archivedSessions.map((item) => item.id),
        [id],
    );
    assert.equal(writes, 1);
});

function unavailableTurn(native: NativeFixture) {
    const thread = row(first, { status: { type: "idle" }, updatedAt: Date.now() / 1000 });
    native.list = (_host, args) => ({ data: args.archived ? [] : [thread], nextCursor: null });
    native.read = () => thread;
    const started = deferred<void>();
    const release = deferred<void>();
    let unavailable = true;
    let reads = 0;
    native.historyPage = async () => {
        reads++;
        started.resolve();
        await release.promise;
        if (unavailable) throw new Error("turn unavailable");
        return {
            data: [{ id: "new", status: "failed", completedAt: 15, items: [] }],
            nextCursor: null,
        };
    };
    return {
        started: started.promise,
        release: () => release.resolve(),
        reads: () => reads,
        recover() {
            unavailable = false;
        },
    };
}

for (const paired of [false, true]) {
    test(`an idle SSH session needs a current turn read after reconnect, Remote Control ${paired}`, {
        timeout: 6000,
    }, async (context) => {
        const { native, service, desktop, id, save } = await sshWindow(context, false);
        await save();
        if (paired) native.hosts.push(controlHost);
        await service.refresh();
        const [prior] = service.snapshot().sessions;
        assert.ok(prior?.id === id && prior.canOpen && !prior.readOnly);
        const route = hostId(remoteName);
        assert.ok(route);
        for (const state of ["disconnected", "connected"])
            for (const hostId of native.hosts)
                desktop.receive({ type: "codex-app-server-connection-changed", hostId, state });
        const turn = unavailableTurn(native);
        const refresh = service.refresh();
        await turn.started;
        const pending = service.snapshot();
        turn.release();
        await refresh;
        const failed = service.snapshot();
        unclassifiedCard(pending, id);
        if (paired) readOnlyCard(pending, encodeCardId(controlHost, first));
        assert.equal(failed.sessions.length, 1);
        const visible = unclassifiedCard(failed, id);
        assert.equal(visible.note, prior.note);
        assert.equal(visible.version, prior.version);
        assert.equal(visible.canArchive, true);
        assert.equal(service.nativeSendTarget(route, first), undefined);
        await verifyOpening(service, id, remoteName);
        turn.recover();
        await service.request("/api/refresh");
        const current = service.snapshot();
        assert.deepEqual(current.recoveringSessions, []);
        assert.deepEqual(
            current.sessions.map((item) => [item.id, item.note, item.state]),
            [[id, "confirmed", "blocked"]],
        );
    });
}

test("a running turn contradicting an idle SSH directory cannot authorize a phase", async (context) => {
    const { native, service, desktop, id, save } = await sshWindow(context, false);
    await save();
    const route = hostId(remoteName);
    assert.ok(route);
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    native.history = () => [{ id: "new", status: "inProgress", startedAt: 2, items: [] }];
    await service.refresh();
    const pending = service.snapshot();
    assert.equal(pending.sessions.length, 1);
    assert.ok(unclassifiedCard(pending, id).canArchive);
    assert.equal(service.nativeSendTarget(route, first), undefined);
    await verifyOpening(service, id, remoteName);
    native.history = () => [{ id: "new", status: "failed", completedAt: 3, items: [] }];
    await service.request("/api/refresh");
    assert.deepEqual(
        service.snapshot().sessions.map((card) => [card.id, card.note, card.state]),
        [[id, "confirmed", "blocked"]],
    );
});

test("a turn disappearing during SSH verification is not an empty history", async (context) => {
    const { native, service, desktop, id, save } = await sshWindow(context, false);
    await save();
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    let reads = 0;
    native.history = () =>
        ++reads === 1 ? [{ id: "new", status: "failed", completedAt: 3, items: [] }] : [];
    await service.refresh();
    unclassifiedCard(service.snapshot(), id);
    await service.request("/api/refresh");
    unclassifiedCard(service.snapshot(), id);
    native.history = () => [{ id: "new", status: "completed", items: [] }];
    await service.request("/api/refresh");
    assert.equal(service.snapshot().sessions[0]?.note, "confirmed");
});

test("a new SSH turn takes over an earlier deferral with one conditional publication", {
    timeout: 5000,
}, async (context) => {
    const { native, service, desktop, id, save, directory } = await sshWindow(context, false);
    await save();
    native.history = completedHistory;
    await service.refresh();
    const { version, inputVersion, sectionVersion } = availableCard(service.snapshot(), id);
    const deferredCard = await service.update({
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "defer",
    });
    assert.equal(deferredCard.session.state, "deferred");
    const nextFile = join(directory, `${first}.${deferredCard.session.version + 1}.json`);
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    native.history = () => [{ id: "new", status: "failed", completedAt: 3, items: [] }];
    const files = native.files;
    assert.ok(files);
    const started = deferred<void>();
    const release = deferred<void>();
    context.after(() => release.resolve());
    native.files = async (method, params, host) => {
        const { path } = params as { path?: string };
        if (method === "fs/writeFile" && path?.includes("/.draft-")) {
            started.resolve();
            await release.promise;
        }
        return files(method, params, host);
    };
    const refresh = service.refresh();
    await started.promise;
    try {
        const pending = availableCard(service.snapshot(), id);
        assert.equal(pending.version, deferredCard.session.version);
        await assert.rejects(readFile(nextFile), { code: "ENOENT" });
        await assert.rejects(
            service.update({
                id,
                version: pending.version,
                inputVersion: pending.inputVersion,
                sectionVersion: pending.sectionVersion,
                intent: "defer",
            }),
        );
    } finally {
        release.resolve();
        await refresh;
    }
    const current = availableCard(service.snapshot(), id);
    assert.equal(current.state, "blocked");
    assert.equal(current.manual, false);
    assert.equal(current.note, "confirmed");
    assert.equal(current.version, deferredCard.session.version + 1);
    assert.equal(JSON.parse(await readFile(nextFile, "utf8")).session.execution.turnId, "new");
});

test("repeated turn failures reduce automatic reads but allow immediate manual recovery", async (context) => {
    const { native, service, desktop, id, save } = await sshWindow(context, false);
    await save();
    const turn = unavailableTurn(native);
    turn.release();
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    for (let poll = 0; poll < 8; poll++) await service.refresh();
    assert.ok(turn.reads() > 0 && turn.reads() < 8, `reads across eight polls: ${turn.reads()}`);
    unclassifiedCard(service.snapshot(), id);
    const reads = turn.reads();
    await service.reconcile(true);
    assert.equal(turn.reads(), reads);
    turn.recover();
    await service.request("/api/refresh");
    assert.equal(service.snapshot().sessions[0]?.state, "blocked");
});

function delayFirstSession(native: NativeFixture, delayed: "turn" | "record") {
    if (delayed === "turn") {
        const slow = unavailableTurn(native);
        const history = native.historyPage;
        assert.ok(history);
        native.historyPage = (args) =>
            args.threadId === first ? history(args) : { data: [], nextCursor: null };
        return slow;
    }
    const files = native.files;
    assert.ok(files);
    const started = deferred<void>();
    const release = deferred<void>();
    native.files = async (method, params, host) => {
        const { path } = params as { path?: string };
        if (method === "fs/readFile" && path?.endsWith(`/${first}.1.json`)) {
            started.resolve();
            await release.promise;
        }
        return files(method, params, host);
    };
    return { started: started.promise, release: () => release.resolve() };
}

type SshBoard = Awaited<ReturnType<typeof sshWindow>>["service"];

async function saveHealthySibling(service: SshBoard, healthy: string) {
    const current = service.snapshot();
    assert.equal(current.sessions.length, 2);
    unclassifiedCard(current, encodeCardId(remoteName, first));
    assert.deepEqual(current.recoveringSessions, []);
    const sibling = availableCard(current, healthy);
    assert.equal(sibling.readOnly, false);
    const { id, version, inputVersion, sectionVersion } = sibling;
    const saved = await service.update({
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "save-note",
        note: "independent",
    });
    assert.equal(saved.session.note, "independent");
}

for (const delayed of ["turn", "record"] as const) {
    test(`an earlier pending SSH ${delayed} does not withhold a healthy session on reconnect`, {
        timeout: 5000,
    }, async (context) => {
        const { native, service, desktop, save } = await sshWindow(context, false);
        await save();
        for (const state of ["disconnected", "connected"])
            desktop.receive({
                type: "codex-app-server-connection-changed",
                hostId: remoteName,
                state,
            });
        const slow = delayFirstSession(native, delayed);
        const threads = [first, second].map((id) =>
            row(id, { status: { type: "idle" }, updatedAt: Date.now() / 1000 }),
        );
        native.list = (_host, args) => ({ data: args.archived ? [] : threads, nextCursor: null });
        native.read = (_host, id) => threads.find((thread) => thread.id === id) ?? assert.fail(id);
        const healthy = encodeCardId(remoteName, second);
        const seen = deferred<boolean>();
        context.after(
            service.subscribe(({ sessions }) => {
                if (sessions.some((item) => item.id === healthy && item.canOpen && !item.readOnly))
                    seen.resolve(true);
            }),
        );
        const refresh = service.refresh();
        try {
            await slow.started;
            const timeout = setTimeout(() => seen.resolve(false), 2000);
            const published = await seen.promise;
            clearTimeout(timeout);
            assert.ok(published);
            await saveHealthySibling(service, healthy);
        } finally {
            slow.release();
            await refresh;
        }
        assert.equal(
            service.snapshot().sessions.find((item) => item.id === healthy)?.note,
            "independent",
        );
    });
}

test("an SSH write cannot publish after the peer that proved its journal reconnects", async (context) => {
    const { native, service, desktop, directory, id, save } = await sshWindow(context, true);
    const files = native.files;
    assert(files);
    native.files = async (method, params, host) => {
        const result = await files(method, params, host);
        const path = (params as { path?: string }).path;
        if (host === remoteName && method === "fs/writeFile" && path?.includes("/.draft-"))
            reconnectLocal(desktop);
        return result;
    };
    await assert.rejects(save(), { message: serviceHostIssue.changed });
    assert.deepEqual(await readdir(directory), ["identity"]);
    readOnlyCard(service.snapshot(), id);
    native.files = files;
    await service.refresh();
    assert.equal((await save()).session.note, "confirmed");
});

test("an SSH reconnect must re-read a previously confirmed version even under the same marker", async (context) => {
    const { service, desktop, directory, id, save } = await sshWindow(context, false);
    await save();
    const path = join(directory, `${first}.1.json`);
    const original = await readFile(path, "utf8");
    const replacement = JSON.parse(original);
    replacement.record.note = "different content";
    await writeFile(path, JSON.stringify(replacement));
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    await service.refresh();
    assert.equal(readOnlyCard(service.snapshot(), id).note, "confirmed");
    await verifyOpening(service, id, remoteName);
    await writeFile(path, original);
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    await service.refresh();
    assert.equal(service.snapshot().sessions[0]?.note, "confirmed");
});

test("a copied SSH marker pauses management before observation and cannot contaminate the local record", async (context) => {
    const { native, service, settings, desktop } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    native.hosts = [localHostId, remoteName];
    settings.taskState = "host";
    let copied = false;
    native.dataHome = (host) => join(directory, host === remoteName && copied ? "other" : "one");
    const thread = (host: string) =>
        row(first, { status: { type: copied && host === remoteName ? "active" : "idle" } });
    native.list = (host, { archived }) => ({
        data: archived ? [] : [thread(host)],
        nextCursor: null,
    });
    native.read = (host) => thread(host);
    native.history = (_id, host) =>
        !copied || host !== remoteName
            ? []
            : [
                  {
                      id: "copied",
                      status: "inProgress",
                      itemsView: "summary",
                      items: [],
                      startedAt: Date.now() / 1000,
                  },
              ];
    await service.refresh();
    const scope = service.snapshot().accountScope;
    const ledger = `enhancer-tasks-v2-${scope}`;
    const copy = join(directory, "other", ledger);
    await mkdir(copy, { recursive: true });
    await writeFile(
        join(copy, "identity"),
        await readFile(join(directory, "one", ledger, "identity")),
    );
    copied = true;
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    await service.refresh();
    const id = encodeCardId(remoteName, first);
    assert.deepEqual(await readdir(copy), ["identity"]);
    readOnlyCard(service.snapshot(), id);
    assert.equal(unclassifiedCard(service.snapshot(), first).readOnly, false);
    await assert.rejects(
        service.update({
            id,
            version: 0,
            inputVersion: 0,
            sectionVersion: null,
            intent: "save-note",
            note: "copy",
        }),
        { message: serviceEditIssue.readOnly },
    );
    copied = false;
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    await service.refresh();
    assert.equal(service.snapshot().recoveringSessions.length, 0);
    assert.deepEqual(
        service.snapshot().sessions.map((card) => card.id),
        [first],
    );
});

for (const evidence of ["shared", "copy", "different", "unavailable"] as const) {
    test(`Remote Control task pairing uses the actual ledger identity, ${evidence}`, async (context) => {
        const { native, service, settings } = fixture(context);
        const directory = await taskFilesFixture(context, native);
        await mkdir(join(directory, "one"));
        settings.taskState = "host";
        settings.projectManagement = true;
        native.hosts = [remoteName, controlHost];
        const project = { id: "shared", name: "Same project", roots: [] };
        const thread = row(first, { projectId: project.id, status: { type: "idle" } });
        native.projects = (host) => (host === localHostId ? [] : [project]);
        native.list = (host, { archived }) => ({
            data: host === localHostId || archived ? [] : [thread],
            nextCursor: null,
        });
        native.read = () => thread;
        const files = native.files;
        assert(files);
        let identityReads = 0;
        const probes: string[] = [];
        native.files = async (method, params, host) => {
            if (host !== controlHost) return files(method, params, host);
            const path = (params as { path?: string }).path;
            assert.equal(method, "fs/readFile");
            if (path?.includes("/.route-")) {
                probes.push(path);
                if (evidence === "copy")
                    return {
                        dataBase64: Buffer.from(path.split(".route-")[1] ?? "").toString("base64"),
                    };
                return files(method, params, host);
            }
            assert.ok(path?.endsWith("/identity"));
            identityReads++;
            if (evidence === "unavailable") throw new Error("Ledger read is unavailable");
            if (evidence === "different")
                return { dataBase64: Buffer.from(crypto.randomUUID()).toString("base64") };
            return files(method, params, host);
        };

        await service.refresh();
        const { sessions, recoveringSessions } = service.snapshot();
        assert.ok(identityReads > 0);
        assert.equal(probes.length, evidence === "copy" || evidence === "shared" ? 1 : 0);
        for (const path of probes) await assert.rejects(readFile(path), { code: "ENOENT" });
        const card = sessions.find((entry) => entry.hostId === remoteName);
        assert.equal(sessions.length, evidence === "shared" ? 1 : 2);
        assert(card && card.hostId === remoteName && !card.readOnly);
        assert.deepEqual(recoveringSessions, []);
        if (evidence !== "shared")
            readOnlyCard(service.snapshot(), encodeCardId(controlHost, first));
        const { id, version, inputVersion, sectionVersion } = card;
        await service.update({
            id,
            version,
            inputVersion,
            sectionVersion,
            intent: "save-note",
            note: "SSH remains available",
        });
        assert.equal(service.snapshot().sessions[0]?.note, "SSH remains available");
    });
}

test("only live peers with a fresh proof can project the same Remote Control session", async (context) => {
    const { native, service, settings, desktop } = fixture(context);
    await taskFilesFixture(context, native);
    settings.taskState = "host";
    native.hosts = [controlHost, remoteName, localHostId];
    const session = row(first, { status: { type: "idle" } });
    native.list = (host, { archived }) => ({
        data: archived ? [] : host === controlHost ? [session, row(second)] : [session],
        nextCursor: null,
    });
    native.read = () => session;
    const files = native.files;
    assert(files);
    let readable = true;
    const probes = new Set<string>();
    native.files = async (method, params, host) => {
        const path = (params as { path?: string }).path;
        if (host === controlHost && path?.includes("/.route-")) {
            assert.equal(method, "fs/readFile");
            assert.ok(!probes.has(path));
            probes.add(path);
            if (!readable) throw new Error("No shared file");
        }
        return files(method, params, host);
    };
    const pending = () => {
        const view = service.snapshot();
        const controls = view.sessions.filter(
            (card) => card.hostId === controlHost && !card.archived,
        );
        return controls.map(({ id }) => readOnlyCard(view, id).id).sort();
    };
    const controlOnly = encodeCardId(controlHost, second);
    const unverified = [encodeCardId(controlHost, first), controlOnly].sort();
    await service.refresh();
    assert.deepEqual(
        service
            .snapshot()
            .sessions.filter((card) => !card.readOnly)
            .map((card) => card.id),
        [first],
    );
    assert.deepEqual(pending(), [controlOnly]);
    readable = false;
    for (const state of ["disconnected", "connected"])
        desktop.receive({
            type: "codex-app-server-connection-changed",
            hostId: controlHost,
            state,
        });
    await service.refresh();
    assert.deepEqual(pending(), unverified);
    readable = true;
    native.hosts = [localHostId, controlHost];
    await service.refresh();
    assert.deepEqual(pending(), [controlOnly]);
    native.hosts = [controlHost];
    await service.refresh();
    assert.deepEqual(pending(), unverified);
    assert.ok(probes.size >= 3);
});

test("host writes stop when the ledger identity changes on a live route", async (context) => {
    const { native, service, settings, desktop } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    native.hosts = [remoteName];
    const thread = row(first, { status: { type: "idle" } });
    native.list = (host, { archived }) => ({
        data: archived || host !== remoteName ? [] : [thread],
        nextCursor: null,
    });
    native.read = () => thread;
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert(card && !card.readOnly);
    const { id, version, inputVersion, sectionVersion, accountScope } = card;
    const edit = { id, version, inputVersion, sectionVersion, intent: "save-note" as const };
    const ledger = join(directory, "one", `enhancer-tasks-v2-${accountScope}`);
    await writeFile(join(ledger, "identity"), crypto.randomUUID());
    await assert.rejects(service.update({ ...edit, note: "stale authority" }), {
        message: authorityIssue.reconnect,
    });
    assert.deepEqual(await readdir(ledger), ["identity"]);
    await service.refresh();
    readOnlyCard(service.snapshot(), id);
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    await service.refresh();
    const [rebound] = service.snapshot().sessions;
    assert(rebound && !rebound.readOnly);
    assert.notEqual(rebound.sectionVersion, sectionVersion);
    await assert.rejects(service.update(edit), { message: serviceEditIssue.card });
});

test("the host rejects a ledger replacement after the write preflight", async (context) => {
    const { native, desktop } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    const store = createTaskStore(desktop);
    desktop.knownHosts();
    const target = await store.target(
        desktop.capture(localHostId),
        "a".repeat(64),
        await desktop.context(),
    );
    const files = native.files;
    assert(files);
    native.files = async (method, params, host) => {
        const { command } = params as { command?: string[] };
        if (method === "command/exec" && command?.at(-1)?.endsWith(".1.json"))
            await writeFile(join(target.directory, "identity"), crypto.randomUUID());
        return files(method, params, host);
    };
    const record: CardRecord = { version: 1, inputVersion: 0, note: "stale authority" };
    await assert.rejects(store.write(target, first, record), { message: authorityIssue.reconnect });
    assert.deepEqual(await readdir(target.directory), ["identity"]);
});

test("a missing confirmed host revision blocks stale writes until readback recovers", async (context) => {
    const { native, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const thread = row(first, { status: { type: "idle" } });
    native.list = (_host, { archived }) => ({ data: archived ? [] : [thread], nextCursor: null });
    native.read = () => thread;
    const edit = ({
        id,
        version,
        inputVersion,
        sectionVersion,
    }: ReturnType<typeof service.snapshot>["sessions"][number]) => ({
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "save-note" as const,
    });
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert(card);
    const { session } = await service.update({ ...edit(card), note: "committed" });
    const ledger = join(directory, "one", `enhancer-tasks-v2-${card.accountScope}`);
    const current = join(ledger, `${first}.${session.version}.json`);
    const original = await readFile(current);
    await unlink(current);
    await assert.rejects(service.update({ ...edit(session), note: "stale revision" }), {
        message: authorityIssue.conflict,
    });
    await service.refresh();
    assert.equal(readOnlyCard(service.snapshot(), card.id).note, "committed");
    assert.deepEqual(await readdir(ledger), ["identity"]);
    const substituted = JSON.parse(original.toString("utf8"));
    substituted.record.note = "same version, different contents";
    await writeFile(current, JSON.stringify(substituted));
    await service.refresh();
    assert.equal(readOnlyCard(service.snapshot(), card.id).note, "committed");
    const restored = JSON.parse(original.toString("utf8"));
    restored.record = Object.fromEntries(Object.entries(restored.record).reverse());
    await writeFile(current, JSON.stringify(restored));
    await service.request("/api/refresh");
    assert.equal(service.snapshot().recoveringSessions.length, 0);
    assert.equal(service.snapshot().sessions[0]?.note, "committed");
});

test("an unreadable host task recovers separately from other sessions on the same host", async (context) => {
    const { native, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const threads = [first, second].map((id) => row(id, { status: { type: "idle" } }));
    native.list = (_host, { archived }) => ({ data: archived ? [] : threads, nextCursor: null });
    native.read = (_host, id) => threads.find((thread) => thread.id === id) ?? assert.fail(id);
    native.history = (id) => (id === first ? completedHistory() : []);
    await service.refresh();
    const revision = (id: ThreadId) => {
        const card = service.snapshot().sessions.find(({ threadId }) => threadId === id);
        assert(card);
        const { version, inputVersion, sectionVersion } = card;
        return { id, version, inputVersion, sectionVersion };
    };
    const saved = await service.update({ ...revision(first), intent: "defer", note: "old" });
    await service.refresh();
    const stale = revision(first);
    const file = (await readdir(directory, { recursive: true })).find((path) =>
        path.endsWith(`/${first}.${saved.session.version}.json`),
    );
    assert(file);
    const prior = JSON.parse(await readFile(join(directory, file), "utf8"));
    assert.equal(prior.schemaVersion, 2);
    assert.equal(prior.session.execution.termination, "completed");
    const nextVersion = saved.session.version + 1;
    const nextFile = join(directory, dirname(file), `${first}.${nextVersion}.json`);
    const read = native.read;
    const paused = pauseRead(native);
    const opening = verifyOpening(service, first, localHostId);
    await paused.started;
    await writeFile(nextFile, "damaged revision");
    const files = native.files;
    assert(files);
    let attempts = 0;
    native.files = (method, params, host) => {
        if (method === "fs/readFile" && (params as { path?: string }).path === nextFile) attempts++;
        return files(method, params, host);
    };
    await service.refresh();
    paused.release();
    await opening;
    native.read = read;
    const snapshot = service.snapshot();
    assert.equal(snapshot.sessions.length, 2);
    assert.equal(availableCard(snapshot, second).readOnly, false);
    const unavailable = readOnlyCard(snapshot, first);
    assert.equal(unavailable.version, saved.session.version);
    assert.equal(unavailable.note, "old");
    assert.equal(unavailable.manual, true);
    await assert.rejects(service.update({ ...stale, intent: "save-note", note: "forged" }), {
        message: serviceEditIssue.readOnly,
    });
    await verifyOpening(service, first, localHostId);
    const other = await service.update({
        ...revision(second),
        intent: "save-note",
        note: "healthy",
    });
    assert.equal(other.session.note, "healthy");
    await writeFile(
        nextFile,
        JSON.stringify({
            ...prior,
            session: { ...prior.session, version: nextVersion, note: "recovered" },
        }),
    );
    await service.refresh();
    assert.equal(attempts, 1);
    readOnlyCard(service.snapshot(), first);
    await service.request("/api/refresh", {});
    assert.equal(attempts, 2);
    assert.deepEqual(service.snapshot().recoveringSessions, []);
    assert.equal(service.snapshot().sessions.find(({ id }) => id === first)?.note, "recovered");
});

test("Remote Control remains visible in migration previews without import permission", async (testContext) => {
    const { desktop, native, records, ledgers, service, settings } = fixture(testContext);
    const directory = await taskFilesFixture(testContext, native);
    await mkdir(join(directory, "one"));
    native.hosts.push(remoteName, controlHost, wslHost);
    native.remoteHostNames = { [controlHost]: "MacBook Remote Control" };
    const controlId = encodeCardId(controlHost, first);
    records[controlId] = { note: "Retained on disk", version: 1, inputVersion: 0 };
    ledgers.set('["account","user"]', {
        ...emptyLedger(),
        batches: [
            {
                id: crypto.randomUUID(),
                createdAt: 1,
                finishedAt: 2,
                items: [
                    {
                        id: controlId,
                        title: "Old remote receipt",
                        version: 1,
                        inputVersion: 0,
                        sectionVersion: null,
                        status: "verified",
                    },
                ],
            },
        ],
    });
    const scanned = new Set<string>();
    native.list = (host, { archived }) => {
        scanned.add(host);
        return { data: archived ? [] : [row(first)], nextCursor: null };
    };
    settings.taskState = "migration";
    await service.refresh();
    const view = service.snapshot();
    assert.deepEqual([...scanned].sort(), [localHostId, controlHost, remoteName]);
    assert.deepEqual(view.sessions.map(({ hostId }) => hostId).sort(), [
        localHostId,
        controlHost,
        remoteName,
    ]);
    assert.equal(view.health.unsupportedRemoteHosts.length, 1);
    assert.equal(view.health.unsupportedRemoteHosts[0]?.hostId, wslHost);
    assert.equal(
        view.sessions.find(({ hostId }) => hostId === controlHost)?.hostLabel,
        "MacBook Remote Control",
    );
    const preview = (await service.request("/api/task-migration/preview")) as {
        hosts: { hostId: string; available: boolean; candidates: { id: string }[] }[];
        oldArchiveBatches: BoardLedger["batches"];
        missingLegacyRecords: string[];
    };
    assert.deepEqual(preview.hosts.map(({ hostId }) => hostId).sort(), [
        localHostId,
        controlHost,
        remoteName,
    ]);
    assert.equal(preview.hosts.find(({ hostId }) => hostId === controlHost)?.available, false);
    assert.equal(preview.oldArchiveBatches[0]?.items[0]?.id, controlId);
    desktop.receive({
        type: "codex-app-server-connection-changed",
        hostId: controlHost,
        state: "disconnected",
    });
    const offline = (await service.request("/api/task-migration/preview")) as typeof preview;
    const host = offline.hosts.find(({ hostId }) => hostId === controlHost);
    assert.equal(host?.available, false);
    assert.deepEqual(host?.candidates, []);
    assert.deepEqual(offline.oldArchiveBatches, []);
    assert.equal(offline.missingLegacyRecords.includes(controlId), false);
    assert.equal(records[controlId]?.note, "Retained on disk");
});

async function controlFixture(context: TestContext, projects: boolean) {
    const { native, service, desktop, settings, ledgers } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    native.dataHome = (host) => join(directory, host === controlHost ? "other" : "one");
    const files = native.files;
    assert(files);
    const writes: string[] = [];
    native.files = async (method, params, host) => {
        if (host === controlHost && !method.startsWith("fs/read")) writes.push(method);
        return files(method, params, host);
    };
    settings.taskState = "host";
    settings.projectManagement = projects;
    native.hosts.push(controlHost);
    const session = row(first, { status: { type: "idle" } });
    native.remoteHostNames = { [controlHost]: "本机" };
    native.list = (host, { archived }) => ({
        data: archived ? (host === controlHost ? [row(second)] : []) : [session],
        nextCursor: null,
    });
    native.read = (_host, id) => (id === first ? session : row(second));
    native.history = (_id, host) => (host === localHostId ? completedHistory() : []);
    native.archive = () => {
        writes.push("archive");
    };
    native.unarchive = () => {
        writes.push("restore");
    };
    return { native, service, desktop, ledgers, writes };
}

function holdSecondPage(context: TestContext, native: NativeFixture) {
    const reading = deferred<void>();
    const page = deferred<ThreadList>();
    const list = native.list;
    context.after(() => page.resolve({ data: [], nextCursor: null }));
    native.list = async (host, args) => {
        if (host !== controlHost || args.archived) return list(host, args);
        if (!args.cursor) return { data: [row(first, { name: "retired" })], nextCursor: "tail" };
        reading.resolve();
        return page.promise;
    };
    return {
        started: reading.promise,
        replace() {
            native.list = (host, args) =>
                host === controlHost && !args.archived
                    ? { data: [row(first, { name: "current" })], nextCursor: null }
                    : list(host, args);
        },
        async deliver() {
            page.resolve({ data: [row(vscode)], nextCursor: null });
            await new Promise<void>((resolve) => setImmediate(resolve));
        },
    };
}

function assertControlOffline(
    offline: ReturnType<ReturnType<typeof createBoardService>["snapshot"]>,
) {
    assert.deepEqual(
        offline.sessions.map(({ id }) => id),
        [first],
    );
    assert.deepEqual(offline.archivedSessions, []);
    assert.deepEqual(offline.recoveringSessions, []);
    assert.equal(
        offline.health.remoteConnections.find((c) => c.hostId === controlHost)?.connected,
        false,
    );
}

for (const timing of ["before", "after"] as const) {
    test(`Remote Control page two from a retired connection arriving ${timing} the fresh directory`, {
        timeout: 5000,
    }, async (context) => {
        const { native, desktop, service, writes } = await controlFixture(context, true);
        await service.refresh();
        const { accountScope } = service.snapshot();
        const page = holdSecondPage(context, native);
        const pending = service.refresh();
        await page.started;
        const change = (state: string) =>
            desktop.receive({
                type: "codex-app-server-connection-changed",
                hostId: controlHost,
                state,
            });
        change("disconnected");
        assertControlOffline(service.snapshot());
        await pending;
        page.replace();
        change("connected");
        const directory = pauseActiveDirectory(context, native);
        const current = service.refresh();
        await directory.started;
        const id = encodeCardId(controlHost, first);
        if (timing === "before") await page.deliver();
        assert.ok(!service.snapshot().sessions.some((card) => card.title === "retired"));
        assert.ok(!service.snapshot().recoveringSessions.some((card) => card.title === "retired"));
        await assert.rejects(service.request("/api/open", { id }));
        directory.release();
        await current;
        if (timing === "after") await page.deliver();
        const fresh = service.snapshot();
        assert.equal(fresh.accountScope, accountScope);
        assert.deepEqual(
            fresh.sessions.filter((card) => !card.archived).map((card) => card.id),
            [first, id],
        );
        assert.equal(readOnlyCard(fresh, id).title, "current");
        assert.deepEqual(writes, []);
    });
}

test("Remote Control disconnect immediately withdraws read-only and archive entries from subscribers", async (context) => {
    const { service, desktop } = await controlFixture(context, true);
    await service.refresh();
    const seen: ReturnType<typeof service.snapshot>[] = [];
    context.after(service.subscribe((snapshot) => seen.push(snapshot)));
    const online = seen.at(-1);
    assert.ok(online);
    readOnlyCard(online, encodeCardId(controlHost, first));
    assert.equal(seen.at(-1)?.archivedSessions.length, 1);
    const packet = desktop.receive({
        type: "codex-app-server-connection-changed",
        hostId: controlHost,
        state: "disconnected",
    });
    assert.ok(packet);
    service.sideChatConnectionChanged(packet.hostId, false);
    assertControlOffline(service.snapshot());
    const pushed = seen.at(-1);
    assert.ok(pushed);
    assertControlOffline(pushed);
});

for (const projects of [false, true]) {
    test(`unverified Remote Control preserves discovery without management, projects ${projects}`, async (context) => {
        const { native, service, ledgers, writes } = await controlFixture(context, projects);
        await service.refresh();
        const id = encodeCardId(controlHost, first);
        const view = service.snapshot();
        const local = view.sessions.find((card) => card.id === first);
        assert.ok(local && !local.readOnly && local.canArchive);
        const isolated = readOnlyCard(view, id);
        await verifyOpening(service, id, controlHost);
        const control = hostId(controlHost);
        assert(control);
        assert.equal(service.nativeSendTarget(control, first), undefined);
        const edit = { id, version: 0, inputVersion: 0, sectionVersion: null };
        await assert.rejects(service.update({ ...edit, intent: "save-note", note: "unsafe" }), {
            message: serviceHostIssue.route,
        });
        await assert.rejects(service.request("/api/archive", { ...archiveClick(local), id }), {
            message: serviceEditIssue.card,
        });
        await assert.rejects(service.request("/api/archive", archiveClick(isolated)), {
            message: serviceHistoryIssue.readOnly,
        });
        const [archived] = view.archivedSessions;
        assert.ok(archived && !archived.canRestore);
        assert.deepEqual(await service.request("/api/archive-read", { id: archived.id }), {
            turns: [],
        });
        await assert.rejects(service.request("/api/archive-restore", { id: archived.id }), {
            message: serviceArchiveIssue.readOnly,
        });
        native.hosts.pop();
        await service.refresh();
        assert.equal(service.snapshot().recoveringSessions.length, 0);
        native.hosts.push(controlHost);
        await service.refresh();
        readOnlyCard(service.snapshot(), id);
        assert.deepEqual(writes, []);
        assert.equal(ledgers.size, 0);
    });
}

test("an unverified Remote Control session stays isolated even without a project pair", async (context) => {
    const { native, service } = fixture(context);
    native.hosts = [controlHost];
    native.list = (_host, { archived }) => ({
        data: [row(archived ? second : first)],
        nextCursor: null,
    });
    native.read = (_host, id) => row(id);
    native.open = ({ hostId }) => assert.equal(hostId, controlHost);
    await service.refresh();
    const id = encodeCardId(controlHost, first);
    readOnlyCard(service.snapshot(), id);
    assert.deepEqual(await service.request("/api/open", { id }), { ok: true });
    await assert.rejects(
        service.update({
            id,
            version: 0,
            inputVersion: 0,
            sectionVersion: null,
            intent: "save-note",
            note: "unsafe",
        }),
        { message: serviceHostIssue.route },
    );
    await assert.rejects(
        service.request("/api/archive-restore", { id: encodeCardId(controlHost, second) }),
        { message: serviceArchiveIssue.readOnly },
    );
});

test("host task migration previews and preserves existing shared records", async (testContext) => {
    const { native, service, settings, records } = fixture(testContext);
    const directory = await taskFilesFixture(testContext, native);
    await mkdir(join(directory, "one"));
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(first)],
        nextCursor: null,
    });
    native.history = () => [];
    native.read = () => row(first);
    records[first] = {
        note: "Original note",
        version: 8,
        inputVersion: 3,
        decision: "defer",
        execution: {
            state: "blocked",
            key: "unverified-phase",
            turnId: "unverified-turn",
            at: 1,
            terminal: false,
            reason: "旧写入缺少执行证据",
        },
    };
    settings.taskState = "migration";
    const preview = (await service.request("/api/task-migration/preview")) as {
        token: string;
        hosts: { candidates: { id: string; action: string }[] }[];
    };
    assert.equal(preview.hosts[0]?.candidates[0]?.action, "import");
    assert.equal(service.snapshot().sessions[0]?.note, "");
    assert.equal(service.snapshot().sessions[0]?.readOnly, true);
    assert.deepEqual(
        await service.request("/api/task-migration/apply", { confirm: preview.token }),
        { token: preview.token, imported: [first], pending: [] },
    );
    assert.equal(service.snapshot().sessions[0]?.note, "Original note");
    assert.equal(service.snapshot().sessions[0]?.state, null);
    await assert.rejects(service.request("/api/task-migration/apply", { confirm: preview.token }), {
        message: serviceArchiveIssue.migration,
    });
    records[first] = { note: "Alternate old note", version: 9, inputVersion: 3 };
    const again = (await service.request("/api/task-migration/preview")) as typeof preview;
    assert.equal(again.hosts[0]?.candidates[0]?.action, "conflict");
    assert.deepEqual(await service.request("/api/task-migration/apply", { confirm: again.token }), {
        token: again.token,
        imported: [],
        pending: [],
    });
    assert.equal(service.snapshot().sessions[0]?.note, "Original note");
});

test("migration retains an archived legacy note through restore without changing native archive state", async (context) => {
    const { native, service, settings, records } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    const session = row(first, { status: { type: "idle" } });
    const note = "Archived note";
    records[first] = { note, version: 8, inputVersion: 3 };
    let archived = true;
    let restores = 0;
    native.list = (_host, args) => ({
        data: args.archived === archived ? [session] : [],
        nextCursor: null,
    });
    native.read = () => session;
    native.history = completedHistory;
    native.archive = () => assert.fail("migration must not archive a native session");
    native.unarchive = () => {
        restores++;
        archived = false;
    };
    await service.refresh();
    assert.equal(service.snapshot().archivedSessions[0]?.note, "");
    assert.equal(records[first].note, note);
    settings.taskState = "migration";
    const preview = (await service.request("/api/task-migration/preview")) as {
        token: string;
        missingLegacyRecords: string[];
        hosts: { candidates: { id: string; archived: boolean; action: string }[] }[];
    };
    assert.deepEqual(preview.missingLegacyRecords, []);
    assert.deepEqual(
        preview.hosts[0]?.candidates.map(({ id, action, archived }) => [id, action, archived]),
        [[first, "import", true]],
    );
    assert.deepEqual(
        await service.request("/api/task-migration/apply", { confirm: preview.token }),
        {
            token: preview.token,
            imported: [first],
            pending: [],
        },
    );
    assert.equal(restores, 0);
    settings.taskState = "host";
    await service.refresh();
    const [card] = service.snapshot().archivedSessions;
    assert.equal(card?.note, note);
    assert.equal(card?.readOnly, true);
    await assert.rejects(service.request("/api/open", { id: first }), {
        message: serviceEditIssue.archived,
    });
    assert.deepEqual(await service.request("/api/archive-restore", { id: first }), {
        restored: true,
    });
    assert.equal(restores, 1);
    await service.refresh();
    assert.equal(service.snapshot().sessions.find(({ id }) => id === first)?.note, note);
});

test("legacy working sections do not prove that migrated sessions are still running or blocked", async (context) => {
    const { native, service, settings, records } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    const legacy = [
        [first, "进行中"],
        [second, "已阻塞"],
    ] as const;
    const threads = legacy.map(([id, name]) => {
        const replica = `legacy-${id}` as NonNullable<Thread["section"]>["id"];
        records[id] = { note: name, version: 1, inputVersion: 0 };
        return row(id, { section: { id: replica, name }, status: { type: "idle" } });
    });
    native.sections = threads.map(({ section }, index) => {
        assert.ok(section);
        return {
            id: `section-${index}` as SidebarContext["sections"][number]["id"],
            name: section.name,
            itemKeys: [],
            hostSectionIds: { local: section.id },
        };
    });
    native.list = (_host, { archived }) => ({
        data: archived ? [] : threads,
        nextCursor: null,
    });
    native.read = (_host, id) => {
        const thread = threads.find((thread) => thread.id === id);
        assert.ok(thread);
        return thread;
    };
    native.history = () => [];
    settings.taskState = "migration";
    const readPreview = async () =>
        (await service.request("/api/task-migration/preview")) as {
            token: string;
            hosts: { candidates: { action: string; source: { state: string } }[] }[];
        };
    const { token } = await readPreview();
    assert.deepEqual(await service.request("/api/task-migration/apply", { confirm: token }), {
        token,
        imported: [first, second],
        pending: [],
    });
    const { hosts } = await readPreview();
    assert.deepEqual(
        hosts[0]?.candidates.map(({ action, source }) => [action, source.state]),
        [
            ["unchanged", "in_progress"],
            ["unchanged", "blocked"],
        ],
    );
    settings.taskState = "host";
    await service.refresh();
    const old = service.snapshot().sessions;
    assert.deepEqual(
        old.map(({ state, note, canDefer, canArchive }) => ({ state, note, canDefer, canArchive })),
        legacy.map(([, note]) => ({ state: null, note, canDefer: false, canArchive: true })),
    );
    native.history = completedHistory;
    await service.request("/api/refresh");
    const cards = service.snapshot().sessions;
    assert.deepEqual(
        cards.map(({ state, note, canDefer }) => ({ state, note, canDefer })),
        legacy.map(([, note]) => ({ state: "review", note, canDefer: true })),
    );
    for (const { id, version, inputVersion, sectionVersion } of cards) {
        const { session } = await service.update({
            id,
            version,
            inputVersion,
            sectionVersion,
            intent: "defer",
        });
        assert.equal(session.state, "deferred");
    }
});

test("a host keeps the original session available until it can confirm the first turn", async (context) => {
    const { native, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const historical = row(first);
    const live = row(second, { updatedAt: Date.now() / 1000, status: { type: "active" } });
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [historical, live],
        nextCursor: null,
    });
    native.read = (_host, id) => (id === first ? historical : live);
    await service.refresh();
    const { sessions, recoveringSessions } = service.snapshot();
    assert.deepEqual(
        sessions.map(({ id, state, version }) => ({ id, state, version })),
        [first, second].map((id) => ({ id, state: null, version: 0 })),
    );
    assert.equal(sessions[0]?.reason, undefined);
    assert.deepEqual(recoveringSessions, []);
    assert.ok(sessions.every((card) => card.canOpen && !card.canDefer));
    await verifyOpening(service, second, localHostId);
    const files = await readdir(directory, { recursive: true });
    assert.ok(!files.some((file) => file.endsWith(".json")));
    assert(sessions[0]);
    const { id, version, inputVersion, sectionVersion } = sessions[0];
    await service.update({
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "save-note",
        note: "Keep",
    });
    historical.status = { type: "active" };
    await service.refresh();
    assert.equal(unclassifiedCard(service.snapshot(), first).note, "Keep");
    unclassifiedCard(service.snapshot(), second);
    const startedAt = Date.now() / 1000;
    native.history = (id) =>
        id === first ? [{ id: "confirmed-turn", status: "inProgress", startedAt, items: [] }] : [];
    await service.refresh();
    const restored = service.snapshot().sessions[0];
    assert.equal(restored?.state, "in_progress");
    assert.equal(restored?.note, "Keep");
    historical.status = { type: "idle" };
    await service.refresh();
    assert.equal(unclassifiedCard(service.snapshot(), first).version, restored.version);
    unclassifiedCard(service.snapshot(), second);
    const completedAt = Date.now() / 1000;
    native.history = (id) =>
        id === first
            ? [{ id: "confirmed-turn", status: "completed", startedAt, completedAt, items: [] }]
            : [];
    service.notice(localHostId, first);
    await service.refresh();
    assert.equal(service.snapshot().sessions[0]?.state, "review");
    assert.equal(service.snapshot().sessions[0]?.reason, cloudIssue.finished);
    assert.equal(service.snapshot().sessions[0]?.version, version + 1);
});

test("a confirmed interruption without an attributed cause becomes terminally blocked", async (context) => {
    const { native, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const startedAt = Date.now() / 1000;
    const thread = row(first, { status: { type: "active" }, updatedAt: startedAt });
    let turn: Turn = { id: "target-turn", status: "inProgress", startedAt, items: [] };
    native.read = () => thread;
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [thread],
        nextCursor: null,
    });
    native.history = () => [turn];
    await service.refresh();
    const running = service.snapshot().sessions[0];
    assert.equal(running?.state, "in_progress");
    thread.status = { type: "idle" };
    turn = { ...turn, status: "interrupted", error: null };
    native.timeline = () => [
        { type: "turnCompleted", turnId: turn.id, status: turn.status, position: 1 },
    ];
    service.notice(localHostId, first);
    await service.refresh();
    const blocked = service.snapshot().sessions[0];
    assert.equal(blocked?.state, "blocked");
    assert.equal(blocked.version, running.version);
    assert.equal(blocked.canDefer, false);
    assert.ok(blocked?.canArchive);
    assert.equal(blocked.codexStatus, serviceHistoryIssue.interrupted);

    const defer = () =>
        service.update({
            id: blocked.id,
            version: blocked.version,
            inputVersion: blocked.inputVersion,
            sectionVersion: blocked.sectionVersion,
            intent: "defer",
        });
    await assert.rejects(defer(), { message: serviceEditIssue.interruption });

    service.notice(localHostId, first);
    await service.refresh();
    assert.equal(service.snapshot().sessions[0]?.state, "blocked");
    assert.equal(service.snapshot().sessions[0]?.version, blocked.version);

    turn = { ...turn, error: { message: "late attribution", codexErrorInfo: "other" } };
    service.notice(localHostId, first);
    await service.refresh();
    const repeated = availableCard(service.snapshot(), first);
    assert.equal(repeated.state, "blocked");
    assert.equal(repeated.canDefer, false);
    assert.equal(repeated.version, blocked.version);
    await assert.rejects(defer(), { message: serviceEditIssue.interruption });
    assert.ok(
        !(await readdir(directory, { recursive: true })).some((path) => path.endsWith(".json")),
    );
});

for (const [kind, status] of [
    ["failure", "failed"],
    ["unattributed interruption", "interrupted"],
] as const) {
    test(`a terminal ${kind} retains native archive independently of deferral`, async (context) => {
        const { native, service, settings } = fixture(context);
        const directory = await taskFilesFixture(context, native);
        await mkdir(join(directory, "one"));
        settings.taskState = "host";
        const { writes } = archiveFixture(native);
        const thread = row(second, { status: { type: "idle" }, updatedAt: Date.now() / 1000 });
        const list = native.list;
        const turn: Turn = {
            id: `${kind}-turn`,
            status,
            items: [],
        };
        native.list = async (host, args) => {
            const result = await list(host, args);
            return {
                ...result,
                data: result.data.map((candidate) =>
                    candidate.id === second ? thread : candidate,
                ),
            };
        };
        native.read = (_host, id) => (id === second ? thread : row(id));
        native.history = (id) => (id === second ? [turn] : []);
        native.timeline = () => [
            { type: "turnCompleted", turnId: turn.id, status: turn.status, position: 1 },
        ];
        service.notice(localHostId, second);
        await service.refresh();

        const initial = service.snapshot().sessions.find(({ id }) => id === second);
        assert(initial);
        assert.equal(initial.state, "blocked");
        assert.equal(initial.canDefer, status === "failed");
        assert.equal(initial.canArchive, true);
        const choice = service.update({
            id: initial.id,
            version: initial.version,
            inputVersion: initial.inputVersion,
            sectionVersion: initial.sectionVersion,
            intent: "defer",
        });
        if (status === "failed") assert.equal((await choice).session.state, "deferred");
        else await assert.rejects(choice, { message: serviceEditIssue.interruption });

        const current = service.snapshot().sessions.find(({ id }) => id === second);
        assert(current);
        const archived = (await service.request("/api/archive", archiveClick(current))) as {
            item: { status: string };
        };
        assert.equal(archived.item.status, "archived");
        assert.deepEqual(writes, [second]);
    });
}

test("a completed turn without completedAt enters review and remains manageable", async (context) => {
    const { native, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const { writes } = archiveFixture(native);
    const thread = row(second, { status: { type: "idle" }, updatedAt: Date.now() / 1000 });
    const turn: Turn = {
        id: "completed-without-time",
        status: "completed",
        startedAt: Date.now() / 1000,
        items: [],
    };
    const list = native.list;
    native.list = async (host, args) => {
        const result = await list(host, args);
        return {
            ...result,
            data: result.data.map((candidate) => (candidate.id === second ? thread : candidate)),
        };
    };
    native.read = (_host, id) => (id === second ? thread : row(id));
    native.history = (id) => (id === second ? [turn] : []);
    service.notice(localHostId, second);
    await service.refresh();

    const review = service.snapshot().sessions.find(({ id }) => id === second);
    assert(review);
    assert.equal(review?.state, "review");
    assert.equal(review?.canDefer, true);
    assert.equal(review?.canArchive, true);
    const deferred = await service.update({
        id: review.id,
        version: review.version,
        inputVersion: review.inputVersion,
        sectionVersion: review.sectionVersion,
        intent: "defer",
    });
    assert.equal(deferred.session.state, "deferred");
    assert.equal(deferred.session.codexStatus, review.codexStatus);
    const current = service.snapshot().sessions.find(({ id }) => id === second);
    assert(current);
    const archived = (await service.request("/api/archive", archiveClick(current))) as {
        item: { status: string };
    };
    assert.equal(archived.item.status, "archived");
    assert.deepEqual(writes, [second]);
});

for (const flag of ["waitingOnApproval", "waitingOnUserInput"] as const) {
    test(`waiting on ${flag} keeps native archive available and rejects deferral`, async (context) => {
        const { native, service, settings } = fixture(context);
        const directory = await taskFilesFixture(context, native);
        await mkdir(join(directory, "one"));
        settings.taskState = "host";
        const thread = row(first, {
            name: "",
            preview: "private",
            status: { type: "active", activeFlags: [flag] },
        });
        const turn: Turn = { id: `${flag}-turn`, status: "inProgress", items: [] };
        native.list = (_host, { archived }) => ({
            data: archived ? [] : [thread],
            nextCursor: null,
        });
        native.read = () => thread;
        native.history = () => [turn];
        await service.refresh();

        const card = service.snapshot().sessions[0];
        assert(card);
        assert.equal(card.state, "blocked");
        assert.equal(card.canDefer, false);
        assert.equal(card.titleFromPreview, true);
        assert.equal(
            card.codexStatus,
            flag === "waitingOnApproval" ? serviceHistoryIssue.approval : serviceHistoryIssue.input,
        );
        assert.equal(card.canArchive, true);
        await assert.rejects(
            service.update({
                id: card.id,
                version: card.version,
                inputVersion: card.inputVersion,
                sectionVersion: card.sectionVersion,
                intent: "defer",
            }),
            { message: serviceEditIssue.busy },
        );
    });
}

test("host deferral requires evidence that execution stopped", async (testContext) => {
    const { native, service, settings } = fixture(testContext);
    const directory = await taskFilesFixture(testContext, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const thread = row(first, { status: { type: "idle" } });
    native.read = () => thread;
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [structuredClone(thread)],
        nextCursor: null,
    });
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert(card);
    const { id, version, inputVersion, sectionVersion } = card;
    const edit = { id, version, inputVersion, sectionVersion, intent: "defer" } as const;
    thread.status = { type: "systemError" };
    await assert.rejects(service.update(edit), { message: serviceEditIssue.busy });
    assert.equal(service.snapshot().sessions[0]?.version, version);
    thread.status = { type: "notLoaded" };
    await assert.rejects(service.update(edit), { message: serviceEditIssue.terminal });
    assert.equal(service.snapshot().sessions[0]?.version, version);
    thread.status = { type: "idle" };
    await assert.rejects(service.update(edit), { message: serviceEditIssue.terminal });
    assert.equal(service.snapshot().sessions[0]?.version, version);
    native.history = completedHistory;
    await assert.rejects(service.update(edit), { message: serviceEditIssue.card });
    await service.refresh();
    const current = availableCard(service.snapshot(), id);
    assert.equal(current.state, "review");
    assert.equal(current.version, version);
    assert.notEqual(current.sectionVersion, sectionVersion);
    const confirmed = await service.update({ ...edit, sectionVersion: current.sectionVersion });
    assert.equal(confirmed.session.state, "deferred");
});

test("a late host phase cannot undo a manual deferral made on that turn", async (testContext) => {
    const { native, service, settings } = fixture(testContext);
    const directory = await taskFilesFixture(testContext, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const startedAt = Date.now() / 1000;
    let session = row(first, { status: { type: "active" }, updatedAt: startedAt });
    let turn: Turn = { id: "turn-one", status: "inProgress", startedAt, items: [] };
    native.read = () => session;
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [session],
        nextCursor: null,
    });
    native.history = () => [turn];
    await service.refresh();
    const running = service.snapshot().sessions[0];
    assert.equal(running?.state, "in_progress");
    assert.ok(running);
    const { id, version, inputVersion, sectionVersion } = running;
    const revision = { id, version, inputVersion, sectionVersion };
    await assert.rejects(service.request("/api/state", { ...revision, state: "review" }), {
        message: storageIssue.intent,
    });
    await assert.rejects(service.update({ ...revision, intent: "defer" }), {
        message: serviceEditIssue.busy,
    });
    assert.equal(service.snapshot().sessions[0]?.version, version);
    turn = { ...turn, status: "completed", completedAt: startedAt + 30 };
    session = row(first, { status: { type: "idle" }, updatedAt: startedAt + 30 });
    service.notice(localHostId, first);
    await service.refresh();
    const [stopped] = service.snapshot().sessions;
    assert.equal(stopped?.state, "review");
    assert(stopped);
    const {
        version: stoppedVersion,
        inputVersion: stoppedInput,
        sectionVersion: stoppedSection,
    } = stopped;
    await service.update({
        id,
        version: stoppedVersion,
        inputVersion: stoppedInput,
        sectionVersion: stoppedSection,
        intent: "defer",
    });
    service.notice(localHostId, first);
    await service.refresh();
    assert.equal(service.snapshot().sessions[0]?.state, "deferred");
    const previous = turn;
    turn = { id: "turn-two", status: "inProgress", startedAt: startedAt - 60, items: [] };
    native.history = () => [turn, previous];
    session = row(first, { status: { type: "active" }, updatedAt: startedAt + 60 });
    service.notice(localHostId, first);
    await service.refresh();
    assert.equal(service.snapshot().sessions[0]?.state, "in_progress");
});

test("note edits preserve the observed phase and verified live changes are reflected on the same turn", async (testContext) => {
    const { native, service, settings } = fixture(testContext);
    const directory = await taskFilesFixture(testContext, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const startedAt = Date.now() / 1000 - 60;
    const session = row(first, { status: { type: "active" }, updatedAt: startedAt });
    native.list = (_host, { archived }) => ({ data: archived ? [] : [session], nextCursor: null });
    native.read = () => session;
    native.history = () => [{ id: "same", status: "inProgress", startedAt, items: [] }];
    await service.refresh();
    session.status = { type: "active", activeFlags: ["waitingOnUserInput"] };
    for (const [status, state, reason] of [
        [{ type: "active", activeFlags: ["waitingOnApproval"] }, "blocked", activityIssue.approval],
        [{ type: "active", activeFlags: ["waitingOnUserInput"] }, "blocked", activityIssue.input],
        [{ type: "systemError" }, "blocked", activityIssue.system],
        [{ type: "active" }, "in_progress", activityIssue.running],
    ] as const) {
        const [card] = service.snapshot().sessions;
        assert.ok(card);
        const { id, version, inputVersion, sectionVersion } = card;
        await service.update({
            id,
            version,
            inputVersion,
            sectionVersion,
            intent: "save-note",
            note: "备注",
        });
        session.status = {
            ...status,
            activeFlags: "activeFlags" in status ? [...status.activeFlags] : [],
        };
        service.notice(localHostId, first);
        await service.refresh();
        const [changed] = service.snapshot().sessions;
        assert.equal(changed?.state, state);
        assert.equal(changed.reason, reason);
        assert.equal(changed.manual, false);
        assert.equal(changed.note, "备注");
        assert.equal(changed.deferReason ?? null, null);
    }
});

test("a current readback can confirm repeated identical waits within one turn", async (context) => {
    const { native, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const session = row(first, { status: { type: "active" } });
    native.list = (_host, { archived }) => ({ data: archived ? [] : [session], nextCursor: null });
    native.read = () => session;
    native.history = () => [{ id: "same", status: "inProgress", startedAt: 7, items: [] }];
    const running = [[], "in_progress"] as const;
    const approval = [["waitingOnApproval"], "blocked"] as const;
    const input = [["waitingOnUserInput"], "blocked"] as const;
    const sequence = [
        running,
        approval,
        running,
        approval,
        running,
        input,
        running,
        input,
        running,
    ];
    for (const [flags, state] of sequence) {
        session.status = { type: "active", activeFlags: [...flags] };
        for (let replay = 0; replay < 2; replay++) {
            service.notice(localHostId, first);
            await service.refresh();
            const [card] = service.snapshot().sessions;
            assert.equal(card?.state, state);
            assert.equal(card.version, 0);
            assert.equal(card.canDefer, false);
        }
    }
});

test("resume automatic checks the current turn even when a scan is waiting, and rejects a retired connection", async (context) => {
    const { desktop, native, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const session = row(first, { status: { type: "idle" } });
    const previous: Turn = { id: "completed", status: "completed", completedAt: 10, items: [] };
    const active: Turn = {
        id: "new",
        status: "inProgress",
        startedAt: 3,
        items: [{ id: "prompt", type: "userMessage" }],
    };
    let history = [previous];
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [structuredClone(session)],
        nextCursor: null,
    });
    native.read = () => structuredClone(session);
    native.history = () => history;
    const revision = () => {
        const [card] = service.snapshot().sessions;
        assert(card);
        const { id, version, inputVersion, sectionVersion } = card;
        return { id, version, inputVersion, sectionVersion };
    };
    await service.refresh();
    const deferred = (await service.update({ ...revision(), intent: "defer" })).session;
    const decision = join(
        directory,
        "one",
        `enhancer-tasks-v2-${deferred.accountScope}`,
        `${first}.${deferred.version}.json`,
    );
    const original = await readFile(decision);
    assert.equal(JSON.parse(original.toString()).session.decision, "defer");
    const paused = pauseRead(native);
    const retired = assert.rejects(service.update({ ...revision(), intent: "resume-automatic" }), {
        message: nativeConnectionIssue.changed,
    });
    await paused.started;
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: "local", state });
    paused.release();
    native.read = () => structuredClone(session);
    await retired;
    await service.refresh();
    assert.equal(revision().version, deferred.version);
    session.status = { type: "notLoaded" };
    history = [];
    await assert.rejects(service.update({ ...revision(), intent: "resume-automatic" }), {
        message: serviceEditIssue.currentTurn,
    });
    const waiting = unclassifiedCard(service.snapshot(), first);
    assert.equal(waiting.manual, false);
    assert.equal(waiting.version, deferred.version);
    assert.deepEqual(await readFile(decision), original);
    history = [previous];
    await service.request("/api/refresh");
    const [stale] = service.snapshot().sessions;
    assert(stale);
    assert.equal(stale.state, "deferred");
    assert.equal(stale.version, deferred.version);
    session.status = { type: "active" };
    history = [active, previous];
    const resumed = (await service.update({ ...revision(), intent: "resume-automatic" })).session;
    assert.equal(resumed.state, "in_progress");
    assert.equal(resumed.version, deferred.version + 1);
    assert.equal(resumed.inputVersion, deferred.inputVersion + 1);
    await service.refresh();
    assert.equal(revision().version, resumed.version);
});

test("host deferral commits once without a legacy title task", async (testContext) => {
    const { native, service, settings } = fixture(testContext);
    const directory = await taskFilesFixture(testContext, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const title = "[待审阅]【进行中】 User-owned title";
    const thread = row(first, { name: title, status: { type: "idle" } });
    native.list = (_host, { archived }) => ({ data: archived ? [] : [thread], nextCursor: null });
    native.read = () => thread;
    native.history = completedHistory;
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert(card);
    const { id, version, inputVersion, sectionVersion } = card;
    const saved = await service.update({
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "defer",
    });
    assert.equal(saved.session.title, title);
    assert.equal(saved.session.state, "deferred");
    assert.equal(Object.hasOwn(saved, "titlePending"), false);
    assert.equal(saved.session.version, version + 1);
    await service.refresh();
    assert.equal(service.snapshot().sessions[0]?.state, "deferred");
    assert.equal(service.snapshot().sessions[0]?.version, version + 1);
});

test("host tasks follow runtime stages without native sidebar sections", async (testContext) => {
    const { native, service, settings } = fixture(testContext);
    const directory = await taskFilesFixture(testContext, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    let now = Date.now();
    testContext.mock.method(Date, "now", () => now);
    const session = row(first, { status: { type: "active" }, updatedAt: now / 1000 });
    const turn: Turn = { id: "running", status: "inProgress", startedAt: now / 1000, items: [] };
    native.list = (_host, { archived }) => ({ data: archived ? [] : [session], nextCursor: null });
    native.read = () => session;
    const preceding: Turn[] = [];
    native.history = () => [turn, ...preceding];
    const card = () => {
        const [session] = service.snapshot().sessions;
        assert.ok(session);
        return session;
    };
    const refresh = async () => {
        service.notice(localHostId, first);
        await service.refresh();
        assert.equal(session.section, null);
        assert.equal(card().title, session.name);
        assert.equal(Object.hasOwn(card(), "titleSyncPending"), false);
    };
    await refresh();
    assert.equal(card().state, "in_progress");
    const { id, version, inputVersion, sectionVersion } = card();
    await service.update({
        id,
        version,
        inputVersion,
        sectionVersion,
        intent: "save-note",
        note: "保存的备注",
    });
    for (const [outcome, expected, reason] of [
        ["failed", "blocked", activityIssue.failed],
        ["interrupted", "blocked", activityIssue.interrupted],
        ["completed", "review", cloudIssue.finished],
    ] as const) {
        now += 3000;
        preceding.unshift(structuredClone(turn));
        Object.assign(turn, { id: outcome, status: "inProgress", startedAt: now / 1000 });
        session.status = { type: "active" };
        await refresh();
        assert.equal(card().state, "in_progress");
        turn.items = [{ id: "retry", type: "error" }];
        await refresh();
        assert.equal(card().state, "in_progress");
        now += 3000;
        turn.status = outcome;
        native.timeline = () => [
            { type: "turnCompleted", turnId: turn.id, status: turn.status, position: 1 },
        ];
        turn.error =
            outcome === "interrupted"
                ? { message: "Host interruption failed", codexErrorInfo: "other" }
                : null;
        turn.completedAt = now / 1000;
        session.status = { type: "idle" };
        await refresh();
        assert.equal(card().state, expected);
        assert.equal(card().reason, reason);
        assert.equal(card().note, "保存的备注");
    }
});

test("a reopened host follows the verified branch without reviving a superseded deferral", async (context) => {
    const writer = fixture(context);
    const directory = await taskFilesFixture(context, writer.native);
    await mkdir(join(directory, "one"));
    const reader = fixture(context);
    const session = row(first, { status: { type: "idle" } });
    const previous: Turn = { id: "same", status: "completed", completedAt: 1000, items: [] };
    let history = [previous];
    writer.native.list = (_host, { archived }) => ({
        data: archived ? [] : [session],
        nextCursor: null,
    });
    writer.native.read = () => session;
    const cursors: (string | null)[] = [];
    writer.native.historyPage = ({ cursor, limit }) => {
        cursors.push(cursor);
        const offset = cursor ? Number(cursor) : 0;
        const end = offset + limit;
        return {
            data: history.slice(offset, end),
            nextCursor: end < history.length ? `${end}` : null,
        };
    };
    Object.assign(reader.native, writer.native);
    writer.settings.taskState = reader.settings.taskState = "host";
    await writer.service.refresh();
    const [card] = writer.service.snapshot().sessions;
    assert.ok(card);
    const { id, version, inputVersion, sectionVersion } = card;
    await writer.service.update({ id, version, inputVersion, sectionVersion, intent: "defer" });
    await reader.service.refresh();
    const deferred = reader.service.snapshot().sessions[0];
    assert.equal(deferred?.state, "deferred");
    const next: Turn = { ...previous, id: "next", completedAt: 500 };
    const recoveredHistory = [
        next,
        ...Array.from({ length: 17 }, (_, i) => ({ ...previous, id: `missed-${i}` })),
        previous,
    ];
    history = recoveredHistory;
    await reader.service.refresh();
    const [confirmed] = reader.service.snapshot().sessions;
    assert.equal(confirmed?.state, "review");
    assert.equal(confirmed?.version, (deferred?.version ?? 0) + 1);
    history = [previous];
    await reader.service.refresh();
    const returned = availableCard(reader.service.snapshot(), first);
    assert.equal(returned.archiveTurnId, previous.id);
    assert.equal(returned.state, "review");
    assert.equal(returned.manual, false);
    assert.equal(returned.version, confirmed.version);
    history = recoveredHistory;
    await reader.service.refresh();
    await reader.service.refresh();
    assert.equal(reader.service.snapshot().sessions[0]?.version, confirmed?.version);
    assert.ok(cursors.length && cursors.every((cursor) => cursor === null));
});

test("a replacement service rejects stale note and archive requests", async (context) => {
    const writer = fixture(context);
    const directory = await taskFilesFixture(context, writer.native);
    await mkdir(join(directory, "one"));
    const reader = fixture(context);
    const thread = row(first, { status: { type: "idle" } });
    writer.native.list = (_host, { archived }) => ({
        data: archived ? [] : [thread],
        nextCursor: null,
    });
    writer.native.read = () => thread;
    writer.native.history = completedHistory;
    const archived: ThreadId[] = [];
    writer.native.archive = (id) => void archived.push(id);
    Object.assign(reader.native, writer.native);
    writer.settings.taskState = reader.settings.taskState = "host";

    function noteEdit(
        { id, version, inputVersion, sectionVersion }: CardRevision & { id: string },
        note: string,
    ) {
        return { id, version, inputVersion, sectionVersion, intent: "save-note", note };
    }

    await writer.service.refresh();
    const [original] = writer.service.snapshot().sessions;
    assert.ok(original);
    await writer.service.request("/api/state", noteEdit(original, "original"));
    const [previous] = writer.service.snapshot().sessions;
    assert.ok(previous);
    await reader.service.refresh();
    const [current] = reader.service.snapshot().sessions;
    assert.ok(current);
    assert.equal(current.version, previous.version);
    assert.equal(current.inputVersion, previous.inputVersion);
    assert.equal(current.note, "original");
    await assert.rejects(reader.service.request("/api/state", noteEdit(previous, "stale")), {
        message: serviceEditIssue.card,
    });
    assert.equal(current.canArchive, true);
    await assert.rejects(reader.service.request("/api/archive", archiveClick(previous)), {
        message: serviceEditIssue.card,
    });
    assert.equal(reader.ledgers.size, 0);
    assert.deepEqual(archived, []);
    assert.equal(reader.service.snapshot().sessions[0]?.note, "original");
    await reader.service.request("/api/state", noteEdit(current, "current"));
    assert.equal(reader.service.snapshot().sessions[0]?.note, "current");
});

function reconnectLocal(desktop: ReturnType<typeof createDesktopConnection>) {
    for (const state of ["disconnected", "connected"])
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: "local", state });
}

for (const operation of ["note", "archive"] as const) {
    test(`compatibility ${operation} rejects an old form after reconnect`, async (context) => {
        const { desktop, ledgers, native, service } = fixture(context);
        const { writes } = archiveFixture(native);
        function session() {
            const card = service.snapshot().sessions.find(({ id }) => id === second);
            assert(card);
            return card;
        }
        function request(card: ReturnType<typeof session>, note: string) {
            const { id, version, inputVersion, sectionVersion } = card;
            return operation === "archive"
                ? service.request("/api/archive", archiveClick(card))
                : service.request("/api/state", {
                      id,
                      version,
                      inputVersion,
                      sectionVersion,
                      intent: "save-note",
                      note,
                  });
        }
        await service.refresh();
        const old = session();
        reconnectLocal(desktop);
        await service.refresh();
        assert.equal(session().version, old.version);
        await assert.rejects(request(old, "stale"), { message: serviceEditIssue.card });
        assert.equal(ledgers.size, 0);
        assert.deepEqual(writes, []);
        assert.equal(session().note, "");
        if (operation === "note") {
            await request(session(), "current");
            assert.equal(session().note, "current");
        } else {
            const current = archiveClick(session());
            const result = await service.request("/api/archive", current);
            assert.partialDeepStrictEqual(result, {
                item: { status: "archived", version: current.version },
            });
            assert.equal(
                (result as { item: { sectionVersion: string } }).item.sectionVersion,
                JSON.stringify(JSON.parse(current.sectionVersion ?? "[]").slice(0, 3)),
            );
            reconnectLocal(desktop);
            await service.refresh();
            assert.deepEqual(await service.request("/api/archive", current), result);
            assert.deepEqual(writes, [second]);
        }
    });
}

async function archiveDuringVerification(context: TestContext) {
    const { native, service, settings, desktop } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const { archivedThreads, writes } = archiveFixture(native);
    const thread = row(second, { status: { type: "idle" }, updatedAt: Date.now() / 1000 });
    let turn: Turn = { id: "verified", status: "completed", completedAt: 10, items: [] };
    native.list = (_host, { archived }) => ({
        data: archived === archivedThreads.has(second) ? [thread] : [],
        nextCursor: null,
    });
    native.read = () => thread;
    native.history = () => [turn];
    await service.refresh();
    const card = service.snapshot().sessions[0];
    assert.ok(card?.canArchive);
    const entered = deferred<void>();
    const release = deferred<void>();
    context.after(() => release.resolve());
    let failRead = false;
    native.read = async () => {
        entered.resolve();
        await release.promise;
        if (failRead) throw new Error("unavailable");
        return thread;
    };
    return {
        native,
        desktop,
        writes,
        failRead() {
            failRead = true;
        },
        archive: () => service.archiveBesideBoard(archiveClick(card), "open-board"),
        async pause() {
            service.notice(localHostId, second);
            const scan = service.refresh();
            await entered.promise;
            return () => {
                release.resolve();
                return scan;
            };
        },
        changeTurn() {
            turn = { ...turn, id: "new", completedAt: 11 };
        },
    };
}

for (const phase of ["before registration", "during registration"] as const) {
    test(`archive waits for a confirmed session being checked ${phase}`, {
        timeout: 5000,
    }, async (context) => {
        const attempt = await archiveDuringVerification(context);
        const ready = deferred<() => Promise<unknown>>();
        if (phase === "during registration") {
            attempt.native.beforeLedgerWrite = async () => {
                delete attempt.native.beforeLedgerWrite;
                ready.resolve(await attempt.pause());
            };
        } else ready.resolve(await attempt.pause());
        const submit = attempt.archive();
        const resume = await ready.promise;
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepEqual(attempt.writes, []);
        await resume();
        const result = (await submit) as { item: { status: string } };
        assert.equal(result.item.status, "archived");
        assert.deepEqual(attempt.writes, [second]);
    });
}

for (const change of ["new turn", "new connection", "new account", "failed read"] as const) {
    test(`archive during verification blocks writes on ${change}`, {
        timeout: 5000,
    }, async (context) => {
        const attempt = await archiveDuringVerification(context);
        const resume = await attempt.pause();
        const outcome = attempt.archive().then(
            (result) => (result as { item: { status: string } }).item.status,
            () => "rejected",
        );
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (change === "new turn") attempt.changeTurn();
        if (change === "new connection") reconnectLocal(attempt.desktop);
        if (change === "new account") attempt.native.accountId = "replacement";
        if (change === "failed read") attempt.failRead();
        if (change === "new account")
            await assert.rejects(resume(), { message: serviceHostIssue.account });
        else await resume();
        assert.ok(["newInput", "rejected"].includes(await outcome));
        assert.deepEqual(attempt.writes, []);
    });
}

test("an archive registered during reconnect cannot dispatch on a replacement connection", async (context) => {
    const { desktop, native, service } = fixture(context);
    const { writes } = archiveFixture(native);
    const started = deferred<void>();
    const release = deferred<void>();
    native.beforeLedgerWrite = async () => {
        started.resolve();
        await release.promise;
    };
    await service.refresh();
    const card = service.snapshot().sessions.find(({ id }) => id === second);
    assert(card);
    const archived = service.request("/api/archive", archiveClick(card));
    try {
        await started.promise;
        reconnectLocal(desktop);
        await service.refresh();
    } finally {
        release.resolve();
    }
    const result = (await archived) as { item: { status: string; message?: string } };
    assert.equal(result.item.status, "rejected");
    assert.equal(result.item.message, serviceArchiveIssue.connection);
    assert.deepEqual(writes, []);
});

for (const result of ["same turn", "unavailable", "new connection", "new account"] as const) {
    test(`a board open during background verification checks the original turn: ${result}`, {
        timeout: 5000,
    }, async (context) => {
        const { native, service, settings, desktop } = fixture(context);
        const directory = await taskFilesFixture(context, native);
        await mkdir(join(directory, "one"));
        settings.taskState = "host";
        const session = row(first, { status: { type: "active" } });
        native.list = (_host, { archived }) => ({
            data: archived ? [] : [session],
            nextCursor: null,
        });
        native.read = () => session;
        native.history = () => [{ id: "current", status: "inProgress", startedAt: 1, items: [] }];
        await service.refresh();
        const card = service.snapshot().sessions[0];
        assert.equal(card?.state, "in_progress");
        const entered = deferred<void>();
        const release = deferred<void>();
        const opened: string[] = [];
        native.read = async () => {
            entered.resolve();
            await release.promise;
            if (result === "unavailable") throw new Error("unavailable");
            return session;
        };
        const scan = service.refresh();
        await entered.promise;
        const opening = service.openBesideBoard(first, async ({ threadId }) => {
            opened.push(threadId);
        });
        assert.deepEqual(opened, []);
        if (result === "new account") native.accountId = "other";
        if (result === "new connection") {
            for (const state of ["disconnected", "connected"])
                desktop.receive({
                    type: "codex-app-server-connection-changed",
                    hostId: localHostId,
                    state,
                });
        }
        release.resolve();
        if (result === "same turn") {
            await opening;
            assert.deepEqual(opened, [first]);
            assert.equal(service.snapshot().sessions[0]?.version, card.version);
        } else {
            await assert.rejects(opening);
            assert.deepEqual(opened, []);
        }
        if (result === "new account") {
            await assert.rejects(scan, { message: serviceHostIssue.account });
            assert.equal(service.snapshot().offline, true);
        } else await scan;
    });
}

test("a saved deferral waits for turn readback at startup and after reconnect", {
    timeout: 12000,
}, async (context) => {
    const writer = fixture(context);
    const directory = await taskFilesFixture(context, writer.native);
    await mkdir(join(directory, "one"));
    const reader = fixture(context);
    const thread = row(first, { status: { type: "idle" } });
    const old: Turn = { id: "old", status: "completed", completedAt: 10, items: [] };
    const changed: Turn = { ...old, id: "changed", completedAt: 11 };
    writer.native.list = (_host, { archived }) => ({
        data: archived ? [] : [thread],
        nextCursor: null,
    });
    writer.native.read = () => thread;
    writer.native.history = () => [old];
    Object.assign(reader.native, writer.native);
    writer.settings.taskState = reader.settings.taskState = "host";
    await writer.service.refresh();
    const oldCard = writer.service.snapshot().sessions[0];
    assert.ok(oldCard);
    const { id, version, inputVersion, sectionVersion } = oldCard;
    const deferredCard = (
        await writer.service.update({ id, version, inputVersion, sectionVersion, intent: "defer" })
    ).session;

    for (const { service, native } of [writer, reader]) {
        if (service === writer.service)
            for (const state of ["disconnected", "connected"])
                writer.desktop.receive({
                    type: "codex-app-server-connection-changed",
                    hostId: "local",
                    state,
                });
        const started = deferred<void>();
        const read = deferred<void>();
        native.historyPage = async ({ cursor }) => {
            started.resolve();
            await read.promise;
            return { data: cursor ? [old] : [changed], nextCursor: cursor ? null : "prior" };
        };
        const refreshing = service.refresh();
        try {
            await started.promise;
            const pending = unclassifiedCard(service.snapshot(), id);
            assert.equal(pending.canArchive, true);
            await verifyOpening(service, id, localHostId);
        } finally {
            read.resolve();
            await refreshing;
        }
        const current = service.snapshot().sessions.find((card) => card.id === id);
        assert.equal(current?.state, "review");
        assert.equal(current?.version, deferredCard.version + 1);
    }
});

test("an in-flight same-column edit cannot persist after the active Codex account switches", async (testContext) => {
    const { native, service, records } = fixture(testContext);
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(first)],
        nextCursor: null,
    });
    native.history = () => [];
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert.ok(card);
    const { id, version, inputVersion, sectionVersion } = card;
    const paused = pauseRead(native);
    const pending = assert.rejects(
        service.update({
            id,
            version,
            inputVersion,
            sectionVersion,
            intent: "save-note",
            note: "旧账号",
        }),
        { message: serviceHostIssue.account },
    );
    await paused.started;
    native.accountId = "next-account";
    await service.refresh();
    paused.release();
    await pending;
    assert.equal(records[first], undefined);
    assert.equal(service.snapshot().sessions[0]?.note, "");
    await assert.rejects(
        service.request(
            "/api/state",
            { id, version, inputVersion, sectionVersion, intent: "save-note", note: "旧账号" },
            '["account","user"]',
        ),
        { message: serviceHostIssue.account },
    );
    assert.equal(records[first], undefined);
});

test("a delayed native preview cannot return the previous account's reply after refresh", async (testContext) => {
    const { native, service } = fixture(testContext);
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(first)],
        nextCursor: null,
    });
    native.history = () => [
        {
            id: "complete",
            status: "completed",
            items: [
                { id: "reply", type: "agentMessage", phase: "final_answer", text: "旧账号回复" },
            ],
        },
    ];
    await service.refresh();
    const paused = pauseRead(native);
    const pending = assert.rejects(service.request("/api/preview-reply", { id: first }), {
        message: serviceHostIssue.account,
    });
    await paused.started;
    native.accountId = "next-account";
    await service.refresh();
    paused.release();
    await pending;
});

test("a stale card cannot save or register an archive after a switch to identical native revisions", async (testContext) => {
    const { native, service, records, ledgers } = fixture(testContext);
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(first)],
        nextCursor: null,
    });
    native.read = () => row(first);
    native.history = () => [];
    await service.refresh();
    const [old] = service.snapshot().sessions;
    assert.ok(old);
    native.accountId = "next-account";
    await service.refresh();
    const [current] = service.snapshot().sessions;
    assert.ok(current);
    assert.equal(old.id, current.id);
    assert.equal(old.version, current.version);
    assert.equal(old.inputVersion, current.inputVersion);
    assert.notEqual(old.sectionVersion, current.sectionVersion);
    assert.notEqual(old.accountScope, current.accountScope);

    const { id, version, inputVersion, sectionVersion, updatedAt } = old;
    const revisions = { id, version, inputVersion, sectionVersion };
    const archiveRequest = { ...revisions, attemptId: crypto.randomUUID(), updatedAt };
    await assert.rejects(
        service.request("/api/state", { ...revisions, intent: "save-note", note: "旧账号草稿" }),
        { message: serviceEditIssue.card },
    );
    await assert.rejects(service.request("/api/archive", archiveRequest), {
        message: serviceEditIssue.card,
    });
    await assert.rejects(
        service.request("/api/archive-batches", {
            id: crypto.randomUUID(),
            items: [revisions],
        }),
        { message: serviceArchiveIssue.incomplete },
    );
    await assert.rejects(
        service.request("/api/archive", { ...archiveRequest, sectionVersion: "[null,null,null]" }),
        { message: serviceEditIssue.card },
    );
    assert.equal(records[first], undefined);
    assert.equal(ledgers.size, 0);
    const submitted = { ...revisions, sectionVersion: current.sectionVersion };
    await service.request("/api/state", {
        ...submitted,
        intent: "save-note",
        note: "当前账号备注",
    });
    assert.equal(service.snapshot().sessions[0]?.note, "当前账号备注");
});

async function switchAwayAndBack({ native, service }: ReturnType<typeof fixture>) {
    const scope = service.snapshot().accountScope;
    native.accountId = "other-account";
    await service.refresh();
    assert.notEqual(service.snapshot().accountScope, scope);
    native.accountId = "account";
    await service.refresh();
    assert.equal(service.snapshot().accountScope, scope);
}

for (const operation of ["note", "archive"] as const) {
    test(`returning to a Codex account does not renew an old ${operation} form`, async (context) => {
        const board = fixture(context);
        const { native, service, records, ledgers } = board;
        const { writes } = archiveFixture(native);
        await service.refresh();
        const previous = service.snapshot().sessions.find(({ id }) => id === second);
        assert(previous);
        await switchAwayAndBack(board);
        await assert.rejects(
            operation === "archive"
                ? service.request("/api/archive", archiveClick(previous))
                : service.request("/api/state", {
                      ...archiveClick(previous),
                      intent: "save-note",
                      note: "old visit",
                  }),
            { message: serviceEditIssue.card },
        );
        assert.equal(records[second], undefined);
        assert.equal(ledgers.size, 0);
        assert.deepEqual(writes, []);
    });
}

test("an in-flight note waiting for native readback cannot write after returning to the same account", async (context) => {
    const board = fixture(context);
    const { native, service, records } = board;
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(first)],
        nextCursor: null,
    });
    native.history = () => [];
    await service.refresh();
    const [previous] = service.snapshot().sessions;
    assert(previous);
    const paused = pauseRead(native);
    const note = service.request("/api/state", {
        ...archiveClick(previous),
        intent: "save-note",
        note: "in flight",
    });
    const rejected = assert.rejects(note, { message: serviceHostIssue.account });
    await paused.started;
    try {
        await switchAwayAndBack(board);
    } finally {
        paused.release();
    }
    await rejected;
    assert.equal(records[first], undefined);
});

test("a prepared host record cannot publish after returning to the same account", async (context) => {
    const board = fixture(context);
    const { native, service, settings } = board;
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    archiveFixture(native);
    await service.refresh();
    const original = service.snapshot().sessions.find(({ id }) => id === second);
    assert(original);
    const written = deferred<void>();
    const release = deferred<void>();
    const files = native.files;
    assert(files);
    const value = "staged note from the old visit";
    native.files = async (method, params, host) => {
        const result = await files(method, params, host);
        const { dataBase64 } = params as { dataBase64?: string };
        if (
            method === "fs/writeFile" &&
            dataBase64 &&
            Buffer.from(dataBase64, "base64").toString().includes(value)
        ) {
            written.resolve();
            await release.promise;
        }
        return result;
    };
    const note = service.request("/api/state", {
        ...archiveClick(original),
        intent: "save-note",
        note: value,
    });
    const rejected = assert.rejects(note, { message: serviceHostIssue.account });
    await written.promise;
    try {
        await switchAwayAndBack(board);
    } finally {
        release.resolve();
    }
    await rejected;
    await service.refresh();
    const current = service.snapshot().sessions.find(({ id }) => id === second);
    assert.equal(current?.note, original.note);
    assert.equal(current?.version, original.version);
    const entry = `${second}.${original.version + 1}.json`;
    assert(!(await readdir(directory, { recursive: true })).some((path) => path.endsWith(entry)));
});

test("returning to a Codex account does not admit a write from its previous ledger queue", async (context) => {
    const board = fixture(context);
    const { native, service, ledgers } = board;
    archiveFixture(native);
    const started = deferred<void>();
    const release = deferred<void>();
    native.beforeLedgerWrite = async () => {
        started.resolve();
        await release.promise;
    };
    await service.refresh();
    const [writtenState, queuedState] = ["review", "blocked"] as const;
    const sort = (state: string) =>
        service.request("/api/column-sort", {
            state,
            version: 0,
            field: "created_at",
            direction: "asc",
        });
    const writing = sort(writtenState);
    await started.promise;
    const queued = sort(queuedState);
    const stale = Promise.all([
        assert.rejects(writing, { message: serviceHostIssue.account }),
        assert.rejects(queued, { message: serviceHostIssue.archiveAccount }),
    ]);
    try {
        await switchAwayAndBack(board);
    } finally {
        release.resolve();
    }
    await stale;
    const [saved] = ledgers.values();
    assert.equal(saved?.columnSorts[writtenState]?.version, 1);
    assert.equal(saved?.columnSorts[queuedState], undefined);
    assert.equal(service.snapshot().columnSorts[writtenState]?.version, 1);
});

function archiveFixture(native: NativeFixture) {
    const replica = "archive-replica" as NonNullable<Thread["section"]>["id"];
    const section = "archive" as SidebarContext["sections"][number]["id"];
    native.sections = [
        { id: section, name: "待归档", hostSectionIds: { local: replica }, itemKeys: [] },
    ];
    const thread = (id: ThreadId) =>
        row(id, { sectionEnteredAt: 10, section: { id: replica, name: "待归档" } });
    const archivedThreads = new Set<ThreadId>([first]);
    const writes: ThreadId[] = [];
    native.list = (_host, { archived }) => ({
        data: [first, second].filter((id) => archived === archivedThreads.has(id)).map(thread),
        nextCursor: null,
    });
    native.read = (_host, id) => thread(id);
    native.history = completedHistory;
    native.archive = (id) => {
        writes.push(id);
        archivedThreads.add(id);
    };
    native.unarchive = (id) => {
        archivedThreads.delete(id);
    };
    return { archivedThreads, writes, sectionVersion: JSON.stringify([replica, section, 10]) };
}

function archiveClick(
    card: ReturnType<ReturnType<typeof createBoardService>["snapshot"]>["sessions"][number],
) {
    const { id, updatedAt, version, inputVersion, sectionVersion, archiveTurnId, archiveInputKey } =
        card;
    return {
        id,
        updatedAt,
        version,
        inputVersion,
        sectionVersion,
        turnId: archiveTurnId,
        inputKey: archiveInputKey,
        attemptId: crypto.randomUUID(),
    };
}

test("archive receipts from disconnected hosts are hidden until the hosts return", async (context) => {
    const { desktop, ledgers, native, service } = fixture(context);
    native.hosts.push(remoteName);
    native.archive = () => assert.fail("A receipt replay must not archive another session");
    const archived = {
        status: "archived" as const,
        title: "Original receipt",
        version: 1,
        inputVersion: 0,
        sectionVersion: null,
        updatedAt: 1,
    };
    const local = { ...archived, id: first };
    const remote = { ...archived, id: encodeCardId(remoteName, first) };
    const mixed = { id: crypto.randomUUID(), items: [local, remote], createdAt: 1, finishedAt: 2 };
    const single = { ...mixed, id: crypto.randomUUID(), items: [remote], single: true as const };
    const saved = { ...emptyLedger(), batches: [mixed, single] };
    ledgers.set('["account","user"]', saved);
    await service.refresh();
    const list = () => service.request("/api/archive-batches");
    const check = (id: string) => service.request("/api/archive-batches/check", { id });
    const replay = () => service.request("/api/archive", { ...remote, attemptId: single.id });
    assert.deepEqual(await list(), { batches: [mixed, single] });
    const setConnection = (state: "connected" | "disconnected") =>
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remoteName, state });
    setConnection("disconnected");
    const visible = { ...mixed, items: [local] };
    assert.deepEqual(await list(), { batches: [visible] });
    assert.deepEqual(await check(mixed.id), { batch: visible });
    await assert.rejects(check(single.id), { message: serviceArchiveIssue.offline });
    await assert.rejects(replay(), { message: serviceArchiveIssue.offline });
    assert.deepEqual(ledgers.get('["account","user"]'), saved);
    setConnection("connected");
    await service.refresh();
    assert.deepEqual(await list(), { batches: [mixed, single] });
    assert.deepEqual(await replay(), { item: remote });
});

for (const mode of ["host", "compat"] as const) {
    test(`an interrupted ${mode} archive preflight permits a new click after returning to the account`, async (context) => {
        const { native, service, settings, ledgers } = fixture(context);
        const { writes } = archiveFixture(native);
        if (mode === "host") {
            const directory = await taskFilesFixture(context, native);
            await mkdir(join(directory, "one"));
            settings.taskState = "host";
        }
        await service.refresh();
        const card = () => {
            const row = service.snapshot().sessions.find(({ id }) => id === second);
            assert(row);
            return row;
        };
        const preflight = deferred<void>();
        const release = deferred<void>();
        const read = native.read;
        assert(read);
        native.read = async (host, id) => {
            native.read = read;
            preflight.resolve();
            await release.promise;
            return read(host, id);
        };
        const oldClick = archiveClick(card());
        const stopped = assert.rejects(service.request("/api/archive", oldClick), {
            message: serviceHostIssue.archiveAccount,
        });
        await preflight.promise;
        try {
            native.accountId = "other-account";
            await service.refresh();
            if (mode === "host") {
                native.accountId = "account";
                await service.refresh();
            } else {
                await service.request("/api/column-sort", {
                    state: "review",
                    version: 0,
                    field: "created_at",
                    direction: "asc",
                });
            }
        } finally {
            release.resolve();
        }
        await stopped;
        if (mode === "compat") {
            const other = ledgers.get(JSON.stringify(["other-account", "user"]));
            assert.deepEqual(other?.batches, []);
            assert.equal(Object.values(other?.columnSorts ?? {})[0]?.version, 1);
        }
        native.accountId = "account";
        await service.refresh();
        assert.deepEqual(writes, []);
        assert.equal(card().archivePending, false);
        const replay = (await service.request("/api/archive", oldClick)) as {
            item: { status: string };
        };
        assert.equal(replay.item.status, "rejected");
        assert.deepEqual(writes, []);
        await service.request("/api/archive", archiveClick(card()));
        assert.deepEqual(writes, [second]);
    });
}

test("a committed archive reservation with an expired visit can be retried without sending it", async (context) => {
    const board = fixture(context);
    const { native, service, ledgers } = board;
    const { writes } = archiveFixture(native);
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert(card?.canArchive);
    const reserved = deferred<void>();
    const release = deferred<void>();
    native.beforeLedgerWrite = async ({ batches }) => {
        if (batches[0]?.items[0]?.status !== "pending") return;
        delete native.beforeLedgerWrite;
        reserved.resolve();
        await release.promise;
    };
    const click = archiveClick(card);
    const stopped = assert.rejects(service.request("/api/archive", click), {
        message: serviceHostIssue.account,
    });
    await reserved.promise;
    try {
        await switchAwayAndBack(board);
    } finally {
        release.resolve();
    }
    await stopped;
    const account = JSON.stringify(["account", "user"]);
    assert.equal(ledgers.get(account)?.batches[0]?.items[0]?.status, "rejected");
    assert.deepEqual(writes, []);
    const [current] = service.snapshot().sessions;
    assert(current && !current.archivePending);
    await service.request("/api/archive", archiveClick(current));
    assert.deepEqual(writes, [second]);
});

test("an archive sent before switching accounts waits for native readback after a lost receipt", async (context) => {
    const board = fixture(context);
    const { native, service } = board;
    const { archivedThreads } = archiveFixture(native);
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert(card?.canArchive);
    const sent = deferred<void>();
    const release = deferred<void>();
    const writes: ThreadId[] = [];
    native.archive = async (id) => {
        writes.push(id);
        sent.resolve();
        await release.promise;
        throw new Error("native reply lost");
    };
    const click = archiveClick(card);
    const stopped = assert.rejects(service.request("/api/archive", click), {
        message: serviceHostIssue.archiveAccount,
    });
    await sent.promise;
    try {
        await switchAwayAndBack(board);
    } finally {
        release.resolve();
    }
    await stopped;
    const [current] = service.snapshot().sessions;
    assert(current?.archivePending);
    await assert.rejects(service.request("/api/archive", archiveClick(current)), {
        message: serviceArchiveIssue.busy,
    });
    archivedThreads.add(second);
    await service.refresh();
    const replay = (await service.request("/api/archive", click)) as { item: { status: string } };
    assert.equal(replay.item.status, "verified");
    assert.deepEqual(writes, [second]);
});

test("loaded side chats are grouped by native host and root, with separate task state", async (testContext) => {
    const { native, service } = fixture(testContext);
    const section = "review" as SidebarContext["sections"][number]["id"];
    const replica = "review-replica" as NonNullable<Thread["section"]>["id"];
    native.hosts = [localHostId, remoteName];
    native.sections = [
        {
            id: section,
            name: "待审阅",
            hostSectionIds: { local: replica, [remoteName]: replica },
            itemKeys: [],
        },
    ];
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(first, { section: { id: replica, name: "待审阅" } })],
        nextCursor: null,
    });
    const sideChats = new Map([
        [
            sideRunning,
            row(sideRunning, {
                name: " ",
                attachedToThreadId: first,
                status: { type: "active", activeFlags: [] },
            }),
        ],
        [
            sideInput,
            row(sideInput, {
                name: " 讨论输入 ",
                attachedToThreadId: sideRunning,
                status: { type: "active", activeFlags: ["waitingOnUserInput"] },
            }),
        ],
        [
            sideApproval,
            row(sideApproval, {
                ephemeral: true,
                status: {
                    type: "active",
                    activeFlags: ["waitingOnUserInput", "waitingOnApproval"],
                },
            }),
        ],
        [
            independent,
            row(independent, {
                attachedToThreadId: null,
                status: { type: "active", activeFlags: [] },
            }),
        ],
        [
            vscode,
            row(vscode, { parentThreadId: first, status: { type: "active", activeFlags: [] } }),
        ],
    ]);
    native.history = (id) => (id === first ? completedHistory() : []);
    native.loaded = (host, { cursor, limit }) => {
        assert.equal(limit, 100);
        if (host !== localHostId) return { data: [sideRunning], nextCursor: null };
        return cursor
            ? { data: [...sideChats.keys()], nextCursor: null }
            : { data: [first, sideRunning], nextCursor: "next" };
    };
    native.sideChatLinks = (host) => ({
        kind: "available",
        links:
            host === localHostId
                ? [{ parentThreadId: sideInput, childThreadId: sideApproval }]
                : [],
    });
    native.read = (host, id) => {
        const thread = sideChats.get(id);
        assert.ok(thread);
        return host === localHostId ? thread : { ...thread, name: "未命名侧边会话" };
    };
    await service.refresh();
    const card = () => service.snapshot().sessions.find(({ hostId }) => hostId === localHostId);
    const initial = card();
    assert.equal(initial?.state, "review");
    assert.equal(initial?.canArchive, true);
    assert.deepEqual(initial?.sideChatActivity, {
        items: [
            { threadId: sideApproval, title: "original", state: "waitingApproval" },
            { threadId: sideInput, title: "讨论输入", state: "waitingInput" },
            {
                threadId: sideRunning,
                title: "未命名侧边会话",
                titleMissing: true,
                state: "running",
            },
        ],
    });
    const remote = service.snapshot().sessions.find(({ hostId }) => hostId === remoteName);
    assert.deepEqual(remote?.sideChatActivity.items, [
        { threadId: sideRunning, title: "未命名侧边会话", state: "running" },
    ]);
    for (const [id, terminal] of [
        [sideApproval, "idle"],
        [sideInput, "systemError"],
        [sideRunning, "notLoaded"],
    ] as const) {
        const thread = sideChats.get(id);
        assert.ok(thread);
        thread.status = { type: terminal };
    }
    await service.refresh();
    assert.deepEqual(card()?.sideChatActivity, { items: [] });
    assert.equal(card()?.state, initial?.state);
    assert.equal(card()?.version, initial?.version);
    assert.equal(card()?.title, initial?.title);
});

test("side-chat read failures and incomplete directories do not block archive", async (testContext) => {
    const { native, service, proofs } = fixture(testContext);
    const { writes } = archiveFixture(native);
    const readMain = native.read;
    assert.ok(readMain);
    native.loaded = () => ({ data: [sideRunning], nextCursor: null });
    native.read = (host, id) =>
        id === sideRunning
            ? row(id, { attachedToThreadId: first, status: { type: "active", activeFlags: [] } })
            : readMain(host, id);
    await service.refresh();
    native.read = (host, id) => {
        if (id === sideRunning) throw new Error("fixture side chat unavailable");
        return readMain(host, id);
    };
    await service.refresh();
    const lookup = (threadId: ThreadId) =>
        service.snapshot().sessions.find((card) => card.threadId === threadId);
    assert.deepEqual(lookup(first)?.sideChatActivity, { items: [] });
    assert.equal(lookup(second)?.canArchive, true);
    assert.equal(Object.hasOwn(service.snapshot().health, "sideChatCoverage"), false);
    let directoryReads = 0;
    native.loaded = () => {
        directoryReads++;
        return { data: [], nextCursor: "repeated" };
    };
    await service.refresh();
    const card = lookup(second);
    assert.ok(card?.canArchive);
    assert.equal(Object.hasOwn(service.snapshot().health, "sideChatError"), false);
    const statusLogs = () => proofs.filter(({ stage }) => stage === "board-side-chat-coverage");
    assert.partialDeepStrictEqual(statusLogs().at(-1)?.detail, {
        hostId: localHostId,
        coverage: "pending",
        error: "已加载会话目录返回了重复的分页游标",
    });
    const afterFailure = statusLogs().length;
    const readsBeforeArchive = directoryReads;
    const response = (await service.request("/api/archive", archiveClick(card))) as {
        item: { status: string };
    };
    assert.equal(response.item.status, "archived");
    assert.equal(directoryReads, readsBeforeArchive);
    assert.deepEqual(writes, [second]);
    await service.refresh();
    assert.equal(statusLogs().length, afterFailure);
});

test("an active temporary side chat without a known parent does not block archive", async (testContext) => {
    const { native, service, proofs } = fixture(testContext);
    const { writes } = archiveFixture(native);
    const readMain = native.read;
    assert.ok(readMain);
    const child = row(sideRunning, {
        ephemeral: true,
        status: { type: "active", activeFlags: [] },
    });
    native.loaded = () => ({ data: [sideRunning], nextCursor: null });
    native.read = (host, id) => (id === sideRunning ? child : readMain(host, id));
    await service.refresh();
    const card = service.snapshot().sessions.find(({ id }) => id === second);
    assert.ok(card?.canArchive);
    assert.deepEqual(card.sideChatActivity, { items: [] });
    assert.partialDeepStrictEqual(
        proofs.findLast(({ stage }) => stage === "board-side-chat-coverage")?.detail,
        { error: "有侧边会话的归属待确认" },
    );
    const outcome = (await service.request("/api/archive", archiveClick(card))) as {
        item: { status: string };
    };
    assert.equal(outcome.item.status, "archived");
    assert.deepEqual(writes, [second]);
});

test("a side chat can start while its main conversation is being archived", async (testContext) => {
    const { native, service } = fixture(testContext);
    const { writes } = archiveFixture(native);
    const readMain = native.read;
    assert.ok(readMain);
    const child = row(sideRunning, { attachedToThreadId: second, status: { type: "idle" } });
    native.loaded = () => ({ data: [sideRunning], nextCursor: null });
    native.read = (host, id) => (id === sideRunning ? child : readMain(host, id));
    await service.refresh();
    const card = () => {
        const result = service.snapshot().sessions.find(({ id }) => id === second);
        assert.ok(result);
        return result;
    };
    const reachedMainVerification = deferred<void>();
    const release = deferred<void>();
    native.read = async (host, id) => {
        if (id === sideRunning) return child;
        reachedMainVerification.resolve();
        await release.promise;
        return readMain(host, id);
    };
    const attempt = service.request("/api/archive", archiveClick(card()));
    await reachedMainVerification.promise;
    child.status = { type: "active", activeFlags: [] };
    service.notice(localHostId, sideRunning, true);
    release.resolve();
    const outcome = (await attempt) as { item: { status: string } };
    assert.equal(outcome.item.status, "archived");
    assert.deepEqual(writes, [second]);
});

test("archive succeeds while a displayed side chat is waiting for input", async (testContext) => {
    const { native, service } = fixture(testContext);
    const { writes } = archiveFixture(native);
    const readMain = native.read;
    assert.ok(readMain);
    const child = row(sideRunning, {
        attachedToThreadId: second,
        status: { type: "active", activeFlags: ["waitingOnUserInput"] },
    });
    native.loaded = () => ({ data: [sideRunning], nextCursor: null });
    native.read = (host, id) => (id === sideRunning ? child : readMain(host, id));
    await service.refresh();
    const card = service.snapshot().sessions.find(({ id }) => id === second);
    assert.ok(card?.canArchive);
    assert.equal(card.sideChatActivity.items[0]?.state, "waitingInput");
    const outcome = (await service.request("/api/archive", archiveClick(card))) as {
        item: { status: string };
    };
    assert.equal(outcome.item.status, "archived");
    assert.deepEqual(writes, [second]);
});

test("a notified side chat cannot publish the older in-flight read", {
    timeout: 5000,
}, async (testContext) => {
    const { native, service } = fixture(testContext);
    archiveFixture(native);
    const started = deferred<void>();
    const earlier = deferred<Thread>();
    const completed = deferred<void>();
    const old = row(sideRunning, {
        attachedToThreadId: second,
        status: { type: "active", activeFlags: [] },
    });
    native.loaded = () => ({ data: [sideRunning], nextCursor: null });
    let count = 0;
    native.read = async (_host, id) => {
        assert.equal(id, sideRunning);
        if (count++ === 0) {
            started.resolve();
            return earlier.promise;
        }
        return { ...old, status: { type: "active", activeFlags: ["waitingOnUserInput"] } };
    };
    const refresh = service.refresh();
    await started.promise;
    const states: string[][] = [];
    const unsubscribe = service.subscribe(({ sessions }) => {
        const card = sessions.find(({ id }) => id === second);
        if (!card) return;
        const items = card.sideChatActivity.items.map((item) => item.state);
        states.push(items);
        if (items.includes("waitingInput")) completed.resolve();
    });
    testContext.after(unsubscribe);
    service.notice(localHostId, sideRunning, true);
    earlier.resolve(old);
    await refresh;
    await completed.promise;
    assert.deepEqual(states[0], []);
    assert.deepEqual(states.at(-1), ["waitingInput"]);
    assert.ok(states.every((items) => !items.includes("running")));
    assert.equal(count, 2);
});

test("only side chats notified during a scan wait for a later read", {
    timeout: 5000,
}, async (testContext) => {
    const { native, service } = fixture(testContext);
    archiveFixture(native);
    await service.refresh();
    const started = deferred<void>();
    const earlier = deferred<Thread>();
    const later = deferred<Thread>();
    const received = deferred<void>();
    const active = (id: ThreadId) =>
        row(id, { attachedToThreadId: second, status: { type: "active", activeFlags: [] } });
    native.loaded = () => ({ data: [sideRunning, sideInput], nextCursor: null });
    let reads = 0;
    native.read = (_host, id) => {
        if (id !== sideInput) return active(id);
        if (reads++ > 0) return later.promise;
        started.resolve();
        return earlier.promise;
    };
    const items = () =>
        service.snapshot().sessions.find(({ id }) => id === second)?.sideChatActivity.items;
    testContext.after(
        service.subscribe(() => {
            if (items()?.some((item) => item.threadId === sideInput)) received.resolve();
        }),
    );
    service.notice(localHostId, sideRunning, true);
    service.notice(localHostId, sideInput, true);
    const refresh = service.refresh();
    await started.promise;
    service.notice(localHostId, sideInput, true);
    service.notice(localHostId, sideInput, true);
    earlier.resolve(active(sideInput));
    await refresh;
    assert.deepEqual(
        items()?.map((item) => item.threadId),
        [sideRunning],
    );
    later.resolve(active(sideInput));
    await received.promise;
    assert.equal(reads, 2);
});

test("unavailable native registration preserves persistent activity and clears on reconnection and account change", async (testContext) => {
    const { desktop, native, service } = fixture(testContext);
    native.hosts = [remoteName];
    const remote = hostId(remoteName);
    assert.ok(remote);
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(first)],
        nextCursor: null,
    });
    native.loaded = () => ({ data: [sideRunning, sideInput], nextCursor: null });
    native.read = (_host, id) =>
        row(id, {
            ...(id === sideRunning ? { attachedToThreadId: first } : { ephemeral: true }),
            status: { type: "active", activeFlags: [] },
        });
    native.sideChatLinks = () => ({
        kind: "unavailable",
        reason: "native registration unavailable",
    });
    await service.refresh();
    const active = () => service.snapshot().sessions[0]?.sideChatActivity;
    assert.deepEqual(active(), {
        items: [{ threadId: sideRunning, title: "original", state: "running" }],
    });
    const connection = (state: string) => {
        desktop.receive({ type: "codex-app-server-connection-changed", hostId: remote, state });
        service.sideChatConnectionChanged(remote, state === "connected");
    };
    connection("error");
    assert.equal(active(), undefined);
    native.loaded = () => ({ data: [sideRunning], nextCursor: null });
    connection("connected");
    await service.refresh();
    assert.deepEqual(active(), {
        items: [{ threadId: sideRunning, title: "original", state: "running" }],
    });
    native.accountId = "second-account";
    native.loaded = () => ({ data: [], nextCursor: null });
    await service.refresh();
    assert.deepEqual(active(), { items: [] });
});

for (const entry of ["board", "recent results", "public API"] as const) {
    test(`archive route ownership follows the ${entry} request`, async (context) => {
        const { native, service } = fixture(context);
        archiveFixture(native);
        const write = native.archive;
        assert.ok(write);
        const events: string[] = [];
        native.preserveBoardOnArchive = (route, target) => {
            assert.equal(route, "board-mount");
            assert.deepEqual(target, { hostId: localHostId, threadId: second });
            events.push("protect");
            return () => events.push("release");
        };
        native.archive = (id, host) => {
            events.push("write");
            return write(id, host);
        };
        await service.refresh();
        const card = service.snapshot().sessions.find(({ id }) => id === second);
        const scope = service.accountScope();
        assert.ok(card && scope);
        const body = archiveClick(card);
        const result =
            entry === "board"
                ? await service.archiveBesideBoard(body, "board-mount")
                : entry === "recent results"
                  ? await service.requestRecentArchive("/api/archive", body, scope, "board-mount")
                  : await service.request("/api/archive", body);
        assert.partialDeepStrictEqual(result, { item: { status: "archived" } });
        assert.deepEqual(
            events,
            entry === "public API" ? ["write"] : ["protect", "write", "release"],
        );
    });
}

test("noninteractive archive blocks waiting and stale turns and allows an explicit retry after a proven rejection", async (testContext) => {
    const { native, service } = fixture(testContext);
    const { archivedThreads, writes } = archiveFixture(native);
    const before = row(second, { status: { type: "active", activeFlags: ["waitingOnApproval"] } });
    let latest: Turn = { id: "turn-a", status: "inProgress", items: [] };
    native.read = (_host, id) => (id === second ? before : row(id));
    native.history = () =>
        latest.id === "turn-b" ? [latest, { ...latest, id: "turn-a" }] : [latest];
    native.list = (_host, { archived }) => ({
        data: [first, second]
            .filter((id) => archivedThreads.has(id) === archived)
            .map((id) => (id === second ? before : row(id))),
        nextCursor: null,
    });
    const current = () => {
        const result = service.snapshot().sessions.find(({ id }) => id === second);
        assert.ok(result);
        return result;
    };
    await service.refresh();
    assert.equal(current().canArchive, true);
    const blocked = (await service.request("/api/archive", archiveClick(current()))) as {
        item: { status: string };
    };
    assert.equal(blocked.item.status, "rejected");
    before.status = { type: "idle" };
    latest.status = "completed";
    await service.refresh();
    const stale = archiveClick(current());
    latest = { ...latest, id: "turn-b" };
    const newTurn = (await service.request("/api/archive", stale)) as { item: { status: string } };
    assert.equal(newTurn.item.status, "newInput");
    assert.deepEqual(writes, []);
    await service.refresh();

    const original = native.archive;
    assert.ok(original);
    native.archive = () => {
        throw Object.assign(new Error("no rollout found"), { code: -32600 });
    };
    const denied = (await service.request("/api/archive", archiveClick(current()))) as {
        item: { status: string };
    };
    assert.equal(denied.item.status, "rejected");
    assert.equal(current().archivePending, false);
    native.archive = original;
    const shown = archiveClick(current());
    before.updatedAt += 1;
    await service.request("/api/archive", shown);
    assert.deepEqual(writes, [second]);
    assert.deepEqual(
        service.snapshot().archivedSessions.map(({ id }) => id),
        [first, second],
    );
});

for (const outcome of ["restored", "no-receipt", "missing", "re-archived"] as const)
    test(`fast native archive undo must pair the original receipt and current directory: ${outcome}`, async (context) => {
        const { service, desktop, native } = fixture(context);
        const { archivedThreads, writes } = archiveFixture(native);
        const invoke = desktop.nativeArchive;
        const token = crypto.randomUUID();
        let missing = false;
        const list = native.list;
        native.list = (host, args) => (missing ? { data: [], nextCursor: null } : list(host, args));
        desktop.nativeArchive = async (connection, operation) => {
            if (operation.action === "archive") {
                await invoke(connection, operation);
                archivedThreads.delete(second);
                return { status: "done", undoToken: token };
            }
            if (operation.action === "read-undo") {
                assert.equal(operation.undoToken, token);
                assert.equal(operation.threadId, second);
                if (outcome === "missing") missing = true;
                if (outcome === "re-archived") archivedThreads.add(second);
                return outcome === "no-receipt" ? { status: "pending" } : { status: "undone" };
            }
            return invoke(connection, operation);
        };
        await service.refresh();
        const card = () => service.snapshot().sessions.find(({ id }) => id === second);
        const active = card();
        assert.ok(active);
        const click = archiveClick(active);
        const request = () => service.request("/api/archive", click);
        const result = await request();
        assert.partialDeepStrictEqual(result, {
            item: { status: outcome === "restored" ? "undone" : "pending" },
        });
        assert.deepEqual(await request(), result);
        assert.deepEqual(writes, [second]);
        if (outcome !== "restored") return;
        await service.refresh();
        const restored = card();
        assert.ok(restored);
        assert.equal(restored.archivePending, false);
        assert.equal(restored.archived, false);
        assert.equal(restored.inputVersion, active.inputVersion);
        desktop.nativeArchive = invoke;
        await service.request("/api/archive", archiveClick(restored));
        assert.deepEqual(writes, [second, second]);
        assert.equal(card()?.archived, true);
    });

test("native archive failure immediately releases the claim for a new click", async (t) => {
    const { native, service, desktop } = fixture(t);
    const { writes } = archiveFixture(native);
    const invoke = desktop.nativeArchive;
    desktop.nativeArchive = async (connection, operation) =>
        operation.action === "archive"
            ? { status: "rejected", message: "归档会话失败" }
            : invoke(connection, operation);
    await service.refresh();
    const card = () => availableCard(service.snapshot(), second);
    const click = archiveClick(card());
    const result = await service.request("/api/archive", click);
    assert.partialDeepStrictEqual(result, {
        item: { status: "rejected", message: "归档会话失败" },
    });
    assert.equal(card().archivePending, false);
    assert.equal(card().canArchive, true);
    desktop.nativeArchive = invoke;
    assert.deepEqual(await service.request("/api/archive", click), result);
    assert.deepEqual(writes, []);
    await service.request("/api/archive", archiveClick(card()));
    assert.deepEqual(writes, [second]);
});

test("a lost archive reply releases the card only after fresh active and archive reads", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { native, service, desktop } = fixture(t);
    const { writes } = archiveFixture(native);
    const invoke = desktop.nativeArchive;
    desktop.nativeArchive = async (connection, operation) =>
        operation.action === "archive" ? { status: "pending" } : invoke(connection, operation);
    await service.refresh();
    const card = () => availableCard(service.snapshot(), second);
    const click = archiveClick(card());
    const replay = () => service.request("/api/archive", click);
    assert.partialDeepStrictEqual(await replay(), { item: { status: "pending" } });
    t.mock.timers.tick(60_000);
    const list = native.list;
    native.list = (host, request) => {
        if (request.archived) throw new Error("offline");
        return list(host, request);
    };
    await service.refresh();
    assert.partialDeepStrictEqual(await replay(), { item: { status: "pending" } });
    native.list = (host, request) =>
        request.archived ? { data: [row(second)], nextCursor: null } : list(host, request);
    await service.refresh();
    assert.partialDeepStrictEqual(await replay(), { item: { status: "pending" } });
    native.list = list;
    await service.refresh();
    assert.partialDeepStrictEqual(await replay(), { item: { status: "rejected" } });
    assert.equal(card().archivePending, false);
    assert.equal(card().canArchive, true);
    assert.deepEqual(writes, []);
    desktop.nativeArchive = invoke;
    await service.request("/api/archive", archiveClick(card()));
    assert.deepEqual(writes, [second]);
});

test("an unconfirmed archive stays in the board until late native readback and never sends again", async (testContext) => {
    const { native, service } = fixture(testContext);
    const { archivedThreads } = archiveFixture(native);
    const open = testContext.mock.fn();
    native.open = open;
    native.closePage = testContext.mock.fn();
    let writes = 0;
    native.archive = () => {
        writes++;
        throw new Error("ack lost");
    };
    await service.refresh();
    const card = service.snapshot().sessions.find(({ id }) => id === second);
    assert.ok(card);
    const result = (await service.request("/api/archive", archiveClick(card))) as {
        item: { status: string };
    };
    assert.equal(result.item.status, "pending");
    assert.equal(
        service.snapshot().sessions.find(({ id }) => id === second)?.archiveChecking,
        true,
    );
    await service.refresh();
    await assert.rejects(service.request("/api/archive", archiveClick(card)), {
        message: serviceArchiveIssue.busy,
    });
    await assert.rejects(service.request("/api/open", { id: second }), {
        message: serviceEditIssue.archive,
    });
    assert.equal(open.mock.callCount(), 0);
    assert.equal(writes, 1);
    archivedThreads.add(second);
    await service.refresh();
    const history = service.snapshot().archivedSessions;
    assert.deepEqual(
        history.map(({ id }) => id),
        [first, second],
    );
    const confirmed = history.find(({ id }) => id === second);
    assert.equal(confirmed?.archivedAt, undefined);
    assert.ok(confirmed?.checkedAt);
    assert.equal(history.find(({ id }) => id === first)?.checkedAt, undefined);
    assert.equal(writes, 1);
});

test("the next active scan carries the archive directory confirmed while it was reading", async (testContext) => {
    const { native, service } = fixture(testContext);
    const { writes } = archiveFixture(native);
    await service.refresh();
    const card = service.snapshot().sessions.find(({ id }) => id === second);
    assert.ok(card);
    const list = native.list;
    const readingActive = deferred<void>();
    const releaseActive = deferred<void>();
    const readingArchives = deferred<void>();
    const failArchives = deferred<void>();
    let delayArchives = false;
    native.list = async (host, request) => {
        if (!request.archived && !request.includedThreadIds) {
            readingActive.resolve();
            await releaseActive.promise;
        } else if (delayArchives) {
            readingArchives.resolve();
            await failArchives.promise;
            throw new Error("archive directory unavailable");
        }
        return list(host, request);
    };
    const refresh = service.refresh();
    try {
        await readingActive.promise;
        await service.request("/api/archive", archiveClick(card));
        delayArchives = true;
        releaseActive.resolve();
        await readingArchives.promise;
        const carried = service.snapshot().archivedSessions.find(({ id }) => id === second);
        assert.equal(carried?.presence, "present");
    } finally {
        releaseActive.resolve();
        failArchives.resolve();
        await refresh;
    }
    const cached = service.snapshot().archivedSessions.find(({ id }) => id === second);
    assert.equal(cached, undefined);
    assert.ok(service.snapshot().recoveringSessions.some((row) => row.id === second));
    assert.deepEqual(writes, [second]);
});

test("host-owned archive claims permit a fresh archive of the same restored session", async (testContext) => {
    const { native, service, settings } = fixture(testContext);
    const directory = await taskFilesFixture(testContext, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const { writes } = archiveFixture(native);
    native.sections?.push({
        id: "review" as SidebarContext["sections"][number]["id"],
        name: "待审阅",
        hostSectionIds: { local: "review-replica" as NonNullable<Thread["section"]>["id"] },
        itemKeys: [],
    });
    const read = native.read;
    assert.ok(read);
    let moved = false;
    function placementAfterRestore(thread: Thread) {
        if (!moved) return thread;
        return {
            ...thread,
            section: {
                id: "review-replica" as NonNullable<Thread["section"]>["id"],
                name: "待审阅",
            },
        };
    }
    native.move = () => {
        moved = true;
    };
    native.read = async (host, id) => placementAfterRestore(await read(host, id));
    await service.refresh();
    const card = () => {
        const current = service.snapshot().sessions.find(({ id }) => id === second);
        assert.ok(current);
        return current;
    };
    const initial = card();
    assert.equal(initial.canArchive, true);
    await service.request("/api/archive", archiveClick(initial));
    assert.equal(card().archived, true);
    assert.deepEqual(await service.request("/api/archive-restore", { id: second }), {
        restored: true,
    });
    await service.refresh();
    assert.equal(card().archivePending, false);
    assert.equal(card().inputVersion, initial.inputVersion);
    await service.request("/api/archive", archiveClick(card()));
    assert.deepEqual(writes, [second, second]);
    assert.deepEqual(
        service.snapshot().archivedSessions.map(({ id }) => id),
        [first, second],
    );
});

test("generic preflight failure releases the host claim before any native archive request", async (context) => {
    const { native, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const { writes } = archiveFixture(native);
    const read = native.read;
    assert.ok(read);
    await service.refresh();
    const card = service.snapshot().sessions.find(({ id }) => id === second);
    assert.ok(card);
    native.read = () => {
        throw new Error("unable to read during preflight");
    };
    const request = archiveClick(card);
    const failure = (await service.request("/api/archive", request)) as {
        item: { status: string; message?: string };
    };
    assert.equal(failure.item.status, "rejected");
    assert.match(failure.item.message ?? "", /unable to read during preflight/);
    assert.deepEqual(writes, []);
    assert.deepEqual(await service.request("/api/archive", request), failure);
    native.read = read;
    await service.request("/api/archive", archiveClick(card));
    assert.deepEqual(writes, [second]);
});

for (const timing of ["before submission", "during native preflight"]) {
    test(`host archive rejects an external archive ${timing}`, async (context) => {
        const { native, service, settings } = fixture(context);
        const directory = await taskFilesFixture(context, native);
        await mkdir(join(directory, "one"));
        settings.taskState = "host";
        const { archivedThreads, writes } = archiveFixture(native);
        await service.refresh();
        const active = () => {
            const card = service.snapshot().sessions.find(({ id }) => id === second);
            assert.ok(card?.canArchive);
            return card;
        };
        const request = archiveClick(active());
        const read = native.read;
        assert.ok(read);
        if (timing === "before submission") {
            archivedThreads.add(second);
        } else {
            native.read = (host, id) => {
                if (id === second) archivedThreads.add(id);
                return read(host, id);
            };
        }
        const result = (await service.request("/api/archive", request)) as {
            item: { status: string; message?: string; archivedAt?: number };
        };
        assert.equal(result.item.status, "rejected");
        assert.equal(result.item.message, serviceArchiveIssue.archived);
        assert.equal(result.item.archivedAt, undefined);
        assert.deepEqual(writes, []);
        assert.deepEqual(await service.request("/api/archive", request), result);

        native.read = read;
        archivedThreads.delete(second);
        await service.refresh();
        await service.request("/api/archive", archiveClick(active()));
        assert.deepEqual(writes, [second]);
    });
}

test("restore resumes after a lost receipt and a fresh board service without resending native restore", async (context) => {
    const { native, service, ledgers } = fixture(context);
    const { archivedThreads } = archiveFixture(native);
    const reviewReplica = "review-replica" as NonNullable<Thread["section"]>["id"];
    native.sections?.push({
        id: "review" as SidebarContext["sections"][number]["id"],
        name: "待审阅",
        hostSectionIds: { local: reviewReplica },
        itemKeys: [],
    });
    let restoredWrites = 0;
    let moves = 0;
    native.unarchive = () => {
        restoredWrites++;
        throw new Error("restore receipt lost");
    };
    const read = native.read;
    assert.ok(read);
    native.move = () => {
        moves++;
    };
    native.read = async (host, id) => ({
        ...(await read(host, id)),
        ...(moves && { section: { id: reviewReplica, name: "待审阅" } }),
    });
    await service.refresh();
    const card = service.snapshot().sessions.find(({ id }) => id === second);
    assert.ok(card);
    await service.request("/api/archive", archiveClick(card));
    await assert.rejects(
        service.request("/api/archive-restore", { id: second }),
        /restore receipt lost/,
    );
    await assert.rejects(service.request("/api/archive-restore", { id: second }), {
        message: serviceArchiveIssue.restorePending,
    });
    assert.equal(restoredWrites, 1);

    archivedThreads.delete(second);
    const restarted = fixture(context);
    Object.assign(restarted.native, native);
    for (const [account, ledger] of ledgers) {
        const saved = structuredClone(ledger);
        const reservation = saved.archiveRestores?.[second];
        if (reservation) delete reservation.attemptId;
        restarted.ledgers.set(account, saved);
    }
    await restarted.service.refresh();
    assert.deepEqual(await restarted.service.request("/api/archive-restore", { id: second }), {
        restored: true,
    });
    assert.equal(restoredWrites, 1);
    assert.equal(moves, 0);
    assert.ok([...restarted.ledgers.values()].every((ledger) => !ledger.archiveRestores?.[second]));
});

for (const boundary of ["preflight", "reservation"] as const) {
    test(`restore cannot send after an account switch during ${boundary}`, async (context) => {
        const board = fixture(context);
        const { native, service, ledgers } = board;
        const { archivedThreads } = archiveFixture(native);
        const writes = context.mock.fn((id: ThreadId) => {
            archivedThreads.delete(id);
        });
        native.unarchive = writes;
        await service.refresh();
        const held = deferred<void>();
        const release = deferred<void>();
        const pause = async () => {
            held.resolve();
            await release.promise;
        };
        if (boundary === "preflight") {
            const list = native.list;
            native.list = async (host, input) => {
                if (!input.archived) {
                    native.list = list;
                    await pause();
                }
                return list(host, input);
            };
        } else {
            native.beforeLedgerWrite = async (ledger) => {
                if (!ledger.archiveRestores?.[first]?.sent) return;
                delete native.beforeLedgerWrite;
                await pause();
            };
        }
        const restore = () => service.request("/api/archive-restore", { id: first });
        const stopped = assert.rejects(restore(), { message: serviceHostIssue.account });
        await held.promise;
        try {
            await switchAwayAndBack(board);
        } finally {
            release.resolve();
        }
        await stopped;
        assert.equal(writes.mock.callCount(), 0);
        assert.ok(archivedThreads.has(first));
        assert.ok([...ledgers.values()].every((ledger) => !ledger.archiveRestores?.[first]));
        assert.deepEqual(await restore(), { restored: true });
        assert.equal(writes.mock.callCount(), 1);
    });
}

test("a definite restore rejection after leaving the account releases only its own reservation", async (context) => {
    const { native, service, ledgers } = fixture(context);
    const { archivedThreads } = archiveFixture(native);
    await service.refresh();
    const sent = deferred<void>();
    const release = deferred<void>();
    native.unarchive = async () => {
        sent.resolve();
        await release.promise;
        throw Object.assign(new Error("restore was refused"), { code: -32600 });
    };
    const restore = () => service.request("/api/archive-restore", { id: first });
    const refused = assert.rejects(restore(), { message: serviceHostIssue.account });
    await sent.promise;
    try {
        native.accountId = "other-account";
        await service.refresh();
        await service.request("/api/column-sort", {
            state: "review",
            version: 0,
            field: "created_at",
            direction: "asc",
        });
    } finally {
        release.resolve();
    }
    await refused;
    const other = ledgers.get(JSON.stringify(["other-account", "user"]));
    assert.equal(other?.archiveRestores, undefined);
    assert.equal(Object.values(other?.columnSorts ?? {})[0]?.version, 1);
    native.accountId = "account";
    native.unarchive = (id) => {
        archivedThreads.delete(id);
    };
    await service.refresh();
    assert.deepEqual(await restore(), { restored: true });
});

test("a restore that might have been sent across an account switch is recovered by readback", async (context) => {
    const board = fixture(context);
    const { native, service, ledgers } = board;
    const { archivedThreads } = archiveFixture(native);
    await service.refresh();
    const sent = deferred<void>();
    const release = deferred<void>();
    const unarchive = context.mock.fn(async () => {
        sent.resolve();
        await release.promise;
        throw new Error("restore reply lost");
    });
    native.unarchive = unarchive;
    const restore = () => service.request("/api/archive-restore", { id: first });
    const interrupted = assert.rejects(restore(), { message: serviceHostIssue.account });
    await sent.promise;
    try {
        await switchAwayAndBack(board);
    } finally {
        release.resolve();
    }
    await interrupted;
    await assert.rejects(restore(), { message: serviceArchiveIssue.restorePending });
    assert.equal(unarchive.mock.callCount(), 1);
    const [saved] = ledgers.values();
    assert.equal(saved?.archiveRestores?.[first]?.sent, true);
    assert.ok(saved?.archiveRestores?.[first]?.attemptId);

    archivedThreads.delete(first);
    await service.refresh();
    assert.deepEqual(await restore(), { restored: true });
    assert.equal(unarchive.mock.callCount(), 1);
    assert.ok([...ledgers.values()].every((ledger) => !ledger.archiveRestores?.[first]));
});

test("archive migration is read-only in preview and continues once for a reconnected owning host", async (testContext) => {
    const { native, service, desktop, records, ledgers, hostRecord } = fixture(testContext);
    const local = localHostId;
    const remote = hostId(remoteName);
    assert.ok(remote);
    native.hosts = [local, remote];
    native.sections = ["待归档", "待审阅"].map((name, index) => ({
        id: `section-${index}` as SidebarContext["sections"][number]["id"],
        name,
        itemKeys: [],
        hostSectionIds: {
            [local]: `local-${index}` as NonNullable<Thread["section"]>["id"],
            [remote]: `remote-${index}` as NonNullable<Thread["section"]>["id"],
        },
    }));
    const placed = (host: string, index: number, at: number) => {
        const section = native.sections?.[index];
        assert.ok(section);
        const id = section.hostSectionIds?.[host];
        assert.ok(id);
        return row(first, { section: { id, name: section.name }, sectionEnteredAt: at });
    };
    const sessions = new Map([
        [local, placed(local, 0, 10)],
        [remote, placed(remote, 0, 10)],
    ]);
    native.list = (host, { archived }) => ({
        data: archived ? [] : [sessions.get(host as typeof local) as Thread],
        nextCursor: null,
    });
    native.read = (host) => sessions.get(host as typeof local) as Thread;
    native.history = completedHistory;
    records[first] = {
        note: "备注",
        version: 3,
        inputVersion: 1,
        manual: true,
        inputKey: '["previous",["later","original"]]',
        confirmedInputKey: '["previous",["original"]]',
    };
    const offlineId = encodeCardId(remote, second);
    const completed = {
        [offlineId]: { from: "section-0", to: "section-1", before: "archived-in-old-section" },
    };
    ledgers.set('["account","user"]', { ...emptyLedger(), archiveMoves: completed });
    const moves: string[] = [];
    native.move = ({ hostId: destination, to }) => {
        const target = to === "section-1" ? 1 : 0;
        moves.push(destination);
        sessions.set(destination as typeof local, placed(destination, target, moves.length + 10));
    };
    await service.refresh();
    const connectivity = (state: string) =>
        desktop.receive({
            type: "codex-app-server-connection-changed",
            hostId: remote,
            state,
        });
    connectivity("disconnected");
    const preview = (await service.request("/api/archive-migration/preview")) as {
        token: string;
        hosts: { hostId: string; available: boolean }[];
        completed: unknown[];
    };
    assert.deepEqual(moves, []);
    assert.deepEqual(
        preview.hosts.map(({ available }) => available),
        [true, false],
    );
    const offline = preview.hosts.find(({ hostId }) => hostId === remote);
    assert.deepEqual(Object.keys(offline ?? {}).sort(), ["available", "error", "hostId"]);
    assert.deepEqual(preview.completed, []);
    assert.deepEqual(ledgers.get('["account","user"]')?.archiveMoves, completed);
    await service.request("/api/archive-migration/apply", { confirm: preview.token });
    await service.refresh();
    assert.deepEqual(moves, [local]);
    connectivity("connected");
    await service.refresh();
    await service.refresh();
    assert.deepEqual(moves, [local, remote]);
    assert.ok(service.snapshot().sessions.every(({ state }) => state === "review"));
    assert.equal(service.snapshot().sessions.find(({ hostId }) => hostId === local)?.note, "备注");
    assert.equal(hostRecord(first)?.inputKey, records[first].inputKey);
    assert.equal(hostRecord(first)?.confirmedInputKey, records[first].confirmedInputKey);
    assert.equal(
        service.snapshot().sessions.find(({ hostId }) => hostId === local)?.followUp,
        true,
    );
    const roll = (await service.request("/api/archive-migration/preview")) as { token: string };
    sessions.set(remote, placed(remote, 1, 50));
    await service.request("/api/archive-migration/rollback", { confirm: roll.token });
    assert.deepEqual(moves, [local, remote, local]);
    assert.equal(sessions.get(remote)?.sectionEnteredAt, 50);
});

test("archive migration reconciles a lost move reply without treating the observed move as reversible", async (context) => {
    const { native, service, ledgers } = fixture(context);
    const local = localHostId;
    const sections = [
        { id: "archive-replica" as NonNullable<Thread["section"]>["id"], name: "待归档" },
        { id: "review-replica" as NonNullable<Thread["section"]>["id"], name: "待审阅" },
    ] as const;
    native.sections = sections.map(({ id, name }, index) => ({
        id: `section-${index}` as SidebarContext["sections"][number]["id"],
        name,
        itemKeys: [],
        hostSectionIds: { [local]: id },
    }));
    let thread = row(first, { section: sections[0], sectionEnteredAt: 10 });
    let sent = 0;
    native.list = (_host, { archived }) => ({ data: archived ? [] : [thread], nextCursor: null });
    native.read = () => thread;
    native.move = () => {
        sent++;
        thread = row(first, { section: sections[1], sectionEnteredAt: 11 });
        throw new Error("迁移回执丢失");
    };
    await service.refresh();
    const preview = (await service.request("/api/archive-migration/preview")) as { token: string };
    await service.request("/api/archive-migration/apply", { confirm: preview.token });
    await service.refresh();
    const move = () => ledgers.get('["account","user"]')?.archiveMoves?.[first];
    assert.equal(sent, 1);
    assert.ok(move()?.before);
    assert.equal(move()?.observed, undefined);
    await service.refresh();
    assert.ok(move()?.observed);
    assert.equal(move()?.after, undefined);
    const rollback = (await service.request("/api/archive-migration/preview")) as { token: string };
    assert.deepEqual(
        await service.request("/api/archive-migration/rollback", { confirm: rollback.token }),
        { results: [] },
    );
    assert.equal(sent, 1);
    assert.deepEqual(thread.section, sections[1]);
});

test("a previously registered unscoped archive batch keeps its pending and unsent semantics", async (testContext) => {
    const { native, service, ledgers } = fixture(testContext);
    const { archivedThreads, writes, sectionVersion } = archiveFixture(native);
    const id = crypto.randomUUID();
    const account = '["account","user"]';
    const target = { id: second, title: "original", version: 0, inputVersion: 0, sectionVersion };
    const previous: BoardLedger = {
        ...emptyLedger(),
        batches: [
            {
                id,
                createdAt: 10,
                finishedAt: null,
                items: [
                    { ...target, id: first, status: "pending" },
                    { ...target, status: "awaiting" },
                ],
            },
        ],
    };
    ledgers.set(account, previous);
    const statuses = () => ledgers.get(account)?.batches[0]?.items.map(({ status }) => status);
    await service.refresh();
    const items = [{ ...target, id: first }, target];
    await assert.rejects(service.request("/api/archive-batches", { id, items }), {
        message: serviceArchiveIssue.incomplete,
    });
    await service.request("/api/archive-batches/check", { id });
    assert.deepEqual(statuses(), ["verified", "awaiting"]);
    assert.deepEqual(writes, []);
    await assert.rejects(service.request("/api/archive", { ...target, batchId: id }), {
        message: serviceArchiveIssue.incomplete,
    });
    assert.deepEqual(writes, []);
    assert.deepEqual(statuses(), ["verified", "awaiting"]);

    const current = service.snapshot().sessions.find((card) => card.id === second);
    assert.ok(current?.canArchive);
    assert.notEqual(current.sectionVersion, sectionVersion);
    const newTarget = {
        ...target,
        sectionVersion: current.sectionVersion,
        updatedAt: current.updatedAt,
        attemptId: crypto.randomUUID(),
    };
    await service.request("/api/archive", newTarget);
    await service.request("/api/archive", newTarget);
    assert.deepEqual(writes, [second]);
    assert.deepEqual(statuses(), ["archived"]);
    assert.ok(archivedThreads.has(second));
    assert.deepEqual(
        service
            .snapshot()
            .archivedSessions.map(({ id }) => id)
            .sort(),
        [first, second],
    );
});

test("a reopened batch reconciles uncached submitted cards on connected hosts independently", async (testContext) => {
    const { native, service, ledgers } = fixture(testContext);
    const { writes, sectionVersion } = archiveFixture(native);
    const remote = JSON.stringify([remoteName, first]);
    const account = '["account","user"]';
    const id = crypto.randomUUID();
    const target = { title: "archive fixture", version: 0, inputVersion: 0, sectionVersion };
    ledgers.set(account, {
        ...emptyLedger(),
        batches: [
            {
                id,
                createdAt: 1,
                finishedAt: 2,
                items: [
                    { ...target, id: remote, status: "pending" },
                    { ...target, id: first, status: "pending" },
                    { ...target, id: second, status: "awaiting" },
                ],
            },
        ],
    });
    let archiveVisible = false;
    const reads: string[] = [];
    native.list = (host, { archived }) => {
        if (archived) reads.push(host);
        return { data: archived && archiveVisible ? [row(first)] : [], nextCursor: null };
    };

    await service.refresh();
    assert.equal(service.snapshot().sessions.length, 0);
    reads.length = 0;
    archiveVisible = true;
    await service.request("/api/archive-batches/check", { id });
    const statuses = () => ledgers.get(account)?.batches[0]?.items.map(({ status }) => status);
    assert.deepEqual(reads, [localHostId]);
    assert.deepEqual(statuses(), ["pending", "verified", "awaiting"]);

    native.hosts.push(remoteName);
    reads.length = 0;
    await service.request("/api/archive-batches/check", { id });
    assert.deepEqual(reads, [remoteName]);
    assert.deepEqual(statuses(), ["verified", "verified", "awaiting"]);
    assert.deepEqual(writes, []);
});

test("remote host labels follow the native names without changing host or card identity", async (testContext) => {
    const { native, service } = fixture(testContext);
    const managedHost = "remote-ssh-codex-managed:00000000-0000-4000-8000-000000000021";
    native.hosts = [localHostId, managedHost, remoteName];
    native.remoteHostNames = { [managedHost]: "MacBook Pro" };
    native.list = (host, { archived }) => ({
        data: !archived && host === managedHost ? [row(first)] : [],
        nextCursor: null,
    });

    await service.refresh();
    const snapshot = service.snapshot();
    const card = snapshot.sessions[0];
    assert.equal(card?.hostLabel, "MacBook Pro");
    assert.equal(card?.hostId, managedHost);
    assert.deepEqual(snapshot.projectCatalog.remoteHosts, [
        { hostId: managedHost, hostLabel: "MacBook Pro" },
        { hostId: remoteName, hostLabel: "fixture" },
    ]);

    native.remoteHostNames = { [managedHost]: "Work Mac" };
    await service.refresh();
    const updated = service.snapshot();
    assert.equal(updated.sessions[0]?.id, card?.id);
    assert.equal(updated.sessions[0]?.hostLabel, "Work Mac");
    assert.equal(updated.health.remoteRegistry[0]?.hostLabel, "Work Mac");
});

test("obsolete archive settings never schedule native writes on the local or SSH host", async (testContext) => {
    const { native, service, settings, ledgers } = fixture(testContext);
    native.hosts = [localHostId, remoteName];
    let time = 1;
    testContext.mock.method(Date, "now", () => time * 1000);
    const obsolete = { autoArchiveSeconds: 1, remoteAutoArchiveSeconds: 1 };
    assert.deepEqual(readSettings({ ...settings, ...obsolete }), {
        ...settings,
        taskState: settings.taskState ?? "migration",
    });
    Object.assign(settings, obsolete);
    const { writes } = archiveFixture(native);
    await service.refresh();
    time = 90000;
    await service.refresh();
    assert.deepEqual(writes, []);
    assert.equal(ledgers.size, 0);
    assert.ok(!("to_archive" in service.snapshot().states));
});

test("opening rejects invalid, undiscovered and mismatched threads and uses the verified host", async (testContext) => {
    const { native, service } = fixture(testContext);
    const closePage = testContext.mock.fn();
    native.closePage = closePage;
    const invalid = "../settings" as ThreadId;
    const remote = hostId(remoteName);
    assert.ok(remote);
    native.hosts = [localHostId, remote];
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(invalid), row(first)],
        nextCursor: null,
    });
    const dispatched: DesktopCommand[] = [];
    const reads: string[] = [];
    native.open = (command) => void dispatched.push(command);
    await service.refresh();
    assert.equal(service.snapshot().sessions.length, 2);
    for (const id of [invalid, second, JSON.stringify([remote, invalid])])
        await assert.rejects(service.request("/api/open", { id }), {
            message: serviceHostIssue.missing,
        });
    const id = JSON.stringify([remote, first]);
    native.read = (host) => {
        reads.push(host);
        return row(second);
    };
    await assert.rejects(service.request("/api/open", { id }), {
        message: nativeConnectionIssue.thread,
    });
    assert.deepEqual(dispatched, []);
    native.read = (host, threadId) => {
        reads.push(host);
        return row(threadId);
    };
    const beforeOpen = service.snapshot().sessions.find(({ id: cardId }) => cardId === id);
    assert(beforeOpen);
    assert.deepEqual(await service.request("/api/open", { id }), { ok: true });
    assert.deepEqual(reads, [remote, remote]);
    const command = {
        accountId: "account",
        userId: "user",
        hostId: remote,
        threadId: first,
        kind: "open",
    };
    assert.deepEqual(dispatched, [command]);
    assert.equal(closePage.mock.callCount(), 1);
    const afterOpen = service.snapshot().sessions.find(({ id: cardId }) => cardId === id);
    assert.deepEqual(
        afterOpen && {
            state: afterOpen.state,
            version: afterOpen.version,
            inputVersion: afterOpen.inputVersion,
            sectionVersion: afterOpen.sectionVersion,
            manual: afterOpen.manual,
        },
        {
            state: beforeOpen.state,
            version: beforeOpen.version,
            inputVersion: beforeOpen.inputVersion,
            sectionVersion: beforeOpen.sectionVersion,
            manual: beforeOpen.manual,
        },
    );
    assert.deepEqual(await service.openBesideBoard(id), {
        accountId: "account",
        userId: "user",
        hostId: remote,
        threadId: first,
    });
    assert.deepEqual(dispatched[1], { ...command, besideBoard: true });
    assert.deepEqual(reads, [remote, remote, remote]);
    assert.equal(closePage.mock.callCount(), 1);
});

test("Codex archive history can be read while normal navigation waits for restoration", async (context) => {
    const { native, service } = fixture(context);
    archiveFixture(native);
    const opened = context.mock.fn();
    const closed = context.mock.fn();
    native.open = opened;
    native.closePage = closed;
    await service.refresh();
    const active = service.snapshot().sessions.find(({ id }) => id === second);
    assert(active);
    await service.request("/api/archive", archiveClick(active));
    assert(service.snapshot().archivedSessions.some(({ id, canOpen }) => id === second && canOpen));
    const beforeRead = service.snapshot().archivedSessions.find(({ id }) => id === second);
    assert(beforeRead);

    const results = await Promise.allSettled([
        service.request("/api/open", { id: second }),
        service.openBesideBoard(second),
    ]);
    for (const result of results) {
        assert.equal(result.status, "rejected");
        assert.ok(result.reason instanceof Error);
        assert.equal(result.reason.message, serviceEditIssue.archived);
    }
    assert.equal(opened.mock.callCount(), 0);
    assert.equal(closed.mock.callCount(), 0);
    assert.deepEqual(await service.request("/api/archive-read", { id: second }), { turns: [] });
    assert.equal(opened.mock.callCount(), 0);
    const afterRead = service.snapshot().archivedSessions.find(({ id }) => id === second);
    assert.deepEqual(
        afterRead && {
            state: afterRead.state,
            version: afterRead.version,
            inputVersion: afterRead.inputVersion,
            sectionVersion: afterRead.sectionVersion,
            manual: afterRead.manual,
        },
        {
            state: beforeRead.state,
            version: beforeRead.version,
            inputVersion: beforeRead.inputVersion,
            sectionVersion: beforeRead.sectionVersion,
            manual: beforeRead.manual,
        },
    );

    assert.partialDeepStrictEqual(await service.request("/api/archive-restore", { id: second }), {
        restored: true,
    });
    assert.deepEqual(await service.request("/api/open", { id: second }), { ok: true });
    assert.equal(opened.mock.callCount(), 1);
    assert.equal(closed.mock.callCount(), 1);
});

test("a host archive confirmed during open verification invalidates the navigation request", async (context) => {
    const { native, service } = fixture(context);
    archiveFixture(native);
    const opened = context.mock.fn();
    native.open = opened;
    await service.refresh();
    const active = service.snapshot().sessions.find(({ id }) => id === second);
    assert(active && native.read);
    const read = native.read;
    const started = deferred<void>();
    const release = deferred<void>();
    let held = false;
    native.read = async (host, id) => {
        if (id === second && !held) {
            held = true;
            started.resolve();
            await release.promise;
        }
        return read(host, id);
    };
    const opening = assert.rejects(service.openBesideBoard(second), {
        message: serviceEditIssue.archived,
    });
    try {
        await started.promise;
        await service.request("/api/archive", archiveClick(active));
        assert(service.snapshot().archivedSessions.some(({ id }) => id === second));
    } finally {
        release.resolve();
        await opening;
    }
    assert.equal(opened.mock.callCount(), 0);
});

test("the open path checks the exact host directory after an external archive", async (context) => {
    const { native, service } = fixture(context);
    const { archivedThreads, writes } = archiveFixture(native);
    const opened = context.mock.fn();
    native.open = opened;
    native.closePage = context.mock.fn();
    const indexedReads: [string, boolean, ThreadId[]][] = [];
    const list = native.list;
    native.list = async (host, input) => {
        const page = await list(host, input);
        const included = input.includedThreadIds;
        if (!included) return page;
        indexedReads.push([host, input.archived, included]);
        return { ...page, data: page.data.filter(({ id }) => included.includes(id)) };
    };
    await service.refresh();
    assert(service.snapshot().sessions.some(({ id, archived }) => id === second && !archived));
    archivedThreads.add(second);
    await assert.rejects(service.request("/api/open", { id: second }), {
        message: serviceEditIssue.archived,
    });
    assert.deepEqual(indexedReads, [
        [localHostId, false, [second]],
        [localHostId, true, [second]],
    ]);
    assert.equal(opened.mock.callCount(), 0);
    assert.deepEqual(writes, []);
});

test("reply preview refuses an externally archived session even while its active card is visible", async (context) => {
    const { native, service } = fixture(context);
    const { archivedThreads } = archiveFixture(native);
    await service.refresh();
    assert(service.snapshot().sessions.some(({ id, archived }) => id === second && !archived));
    archivedThreads.add(second);
    await assert.rejects(service.request("/api/preview-reply", { id: second }), {
        message: serviceEditIssue.archived,
    });
});

for (const { path, id, message } of [
    { path: "/api/preview-reply", id: second, message: serviceEditIssue.archived },
    {
        path: "/api/archive-read",
        id: first,
        message: serviceArchiveIssue.stillArchived,
    },
]) {
    test(`${path} refuses a reply if its host directory changes during the transcript read`, async (context) => {
        const { native, service } = fixture(context);
        const { archivedThreads } = archiveFixture(native);
        const read = native.read;
        assert.ok(read);
        const turns: Turn[] = [
            {
                id: "complete",
                status: "completed",
                items: [
                    {
                        id: "reply",
                        type: "agentMessage",
                        phase: "final_answer",
                        text: "Fixture reply",
                    },
                ],
            },
        ];
        native.history = () => turns;
        await service.refresh();
        const started = deferred<void>();
        const release = deferred<void>();
        native.read = async (host, threadId) => {
            started.resolve();
            await release.promise;
            return { ...(await read(host, threadId)), turns };
        };
        const stale = assert.rejects(service.request(path, { id }), { message });
        await started.promise;
        if (id === second) archivedThreads.add(id);
        else archivedThreads.delete(id);
        release.resolve();
        await stale;

        await service.refresh();
        const currentPath = id === second ? "/api/archive-read" : "/api/preview-reply";
        assert.match(JSON.stringify(await service.request(currentPath, { id })), /Fixture reply/);
    });
}

for (const mode of ["compatibility", "host"] as const) {
    test(`${mode} notes do not write a card archived since discovery`, async (context) => {
        const { native, records, service, settings } = fixture(context);
        const directory = await taskFilesFixture(context, native);
        await mkdir(join(directory, "one"));
        if (mode === "host") settings.taskState = "host";
        const { archivedThreads } = archiveFixture(native);
        await service.refresh();
        const card = service.snapshot().sessions.find(({ id }) => id === second);
        assert(card && !card.readOnly);
        archivedThreads.add(second);
        const { id, version, inputVersion, sectionVersion } = card;
        await assert.rejects(
            service.update({
                id,
                version,
                inputVersion,
                sectionVersion,
                intent: "save-note",
                note: "stale",
            }),
            { message: serviceEditIssue.archived },
        );
        assert.equal(records[id]?.version, undefined);
        const files = await readdir(directory, { recursive: true });
        assert(!files.some((path) => path.endsWith(`/${id}.${version + 1}.json`)));
    });
}

test("externally archived Codex history can be read and restored without changing placement", async (context) => {
    const { native, service, ledgers } = fixture(context);
    const { archivedThreads, writes } = archiveFixture(native);
    const read = native.read;
    assert(read);
    const message = {
        id: "user-first",
        type: "userMessage",
        content: [{ type: "text", text: "Original message" }],
    };
    native.read = async (host, id) => ({
        ...(await read(host, id)),
        turns: [{ id: "past-turn", status: "completed", items: [message] }],
    });
    native.move = () => assert.fail("restoring an external archive changed placement");
    const unarchive = context.mock.fn((id: ThreadId) => {
        archivedThreads.delete(id);
        throw new Error("lost native restore receipt");
    });
    native.unarchive = unarchive;
    native.open = context.mock.fn();
    native.closePage = context.mock.fn();
    await service.refresh();
    const history = service.snapshot().archivedSessions.find(({ id }) => id === first);
    assert(history?.canOpen && history.canRestore);
    assert.equal(history.archivedAt, undefined);
    assert.deepEqual(await service.request("/api/archive-read", { id: first }), {
        turns: [
            {
                id: "past-turn",
                status: "completed",
                messages: [{ id: message.id, role: message.type, text: "Original message" }],
            },
        ],
    });
    archivedThreads.delete(first);
    await assert.rejects(service.request("/api/archive-read", { id: first }), {
        message: serviceArchiveIssue.stillArchived,
    });
    archivedThreads.add(first);
    assert.deepEqual(await service.request("/api/archive-restore", { id: first }), {
        restored: true,
    });
    assert.equal(unarchive.mock.callCount(), 1);
    assert.deepEqual(writes, []);
    assert.ok([...ledgers.values()].every((ledger) => !ledger.archiveRestores?.[first]));
    assert.deepEqual(await service.request("/api/open", { id: first }), { ok: true });
});

test("discovery pages interactive sources across all providers and keeps the newest duplicate", async (testContext) => {
    const { native, service } = fixture(testContext);
    const requested: (string | null)[] = [];
    const available = [
        Object.assign(row(first, { source: "cli", name: "latest" }), { modelProvider: "openai" }),
        Object.assign(row(vscode), { modelProvider: "fixture-provider" }),
        Object.assign(row(first, { source: "cli", name: "older" }), { modelProvider: "openai" }),
        Object.assign(row(second, { source: "appServer" }), { modelProvider: "fixture-provider" }),
        row("child" as ThreadId, { source: { subAgent: "review" } }),
    ];
    native.list = (_host, args) => {
        assert.deepEqual(args.sourceKinds, ["cli", "vscode", "appServer", "exec"]);
        assert.deepEqual(args.modelProviders, []);
        assert.equal(args.limit, 2);
        if (args.archived) return { data: [], nextCursor: null };
        requested.push(args.cursor);
        const offset = Number(args.cursor ?? "0");
        return {
            data: available.slice(offset, offset + args.limit),
            nextCursor: offset + args.limit < available.length ? String(offset + args.limit) : "",
        };
    };
    await service.refresh();
    assert.deepEqual(requested, [null, "2", "4"]);
    const { sessions, health } = service.snapshot();
    assert.equal(health.scanComplete, true);
    assert.deepEqual(
        sessions.map(({ id, title }) => [id, title]),
        [
            [first, "latest"],
            [vscode, "original"],
            [second, "original"],
        ],
    );
});

test("host refresh keeps one identity per thread across reordered page boundaries", async (context) => {
    const { native, service, settings } = fixture(context);
    settings.taskState = "host";
    await mkdir(join(await taskFilesFixture(context, native), "one"));
    native.history = () => [];
    const entry = (id: ThreadId) => row(id, { status: { type: "idle" } });
    native.read = (_host, id) => entry(id);
    for (const [head, tail] of [
        [
            [first, second],
            [second, vscode],
        ],
        [
            [vscode, first],
            [first, second],
        ],
        [[second, vscode], [first]],
    ] as const) {
        const cursors: (string | null)[] = [];
        native.list = (_host, { archived, cursor }) => {
            if (archived) return { data: [], nextCursor: null };
            cursors.push(cursor);
            return { data: (cursor ? tail : head).map(entry), nextCursor: cursor ? null : "next" };
        };
        await service.refresh();
        const { sessions, recoveringSessions, health } = service.snapshot();
        assert.equal(health.scanComplete, true);
        assert.deepEqual(cursors, [null, "next"]);
        assert.deepEqual(recoveringSessions, []);
        assert.deepEqual(sessions.map(({ id }) => id).sort(), [first, second, vscode]);
        assert(sessions.every(({ presence }) => presence === "present"));
    }
});

test("a late second Codex page cannot publish either page after an account switch", {
    timeout: 5000,
}, async (context) => {
    const { native, service } = fixture(context);
    const requested = deferred<void>();
    const release = deferred<void>();
    native.list = async (_host, { archived, cursor }) => {
        if (archived) return { data: [], nextCursor: null };
        if (native.accountId === "next")
            return { data: [row(first, { name: "next" })], nextCursor: null };
        if (!cursor) return { data: [row(first)], nextCursor: "old" };
        requested.resolve();
        await release.promise;
        return { data: [row(second)], nextCursor: null };
    };
    const pending = service.refresh();
    await requested.promise;
    const initial = service.snapshot().accountScope;
    native.accountId = "next";
    release.resolve();
    await assert.rejects(pending, { message: serviceHostIssue.account });
    const discarded = service.snapshot();
    assert.equal(discarded.offline, true);
    assert.equal(discarded.health.scanComplete, false);
    assert.deepEqual([...discarded.sessions, ...discarded.recoveringSessions], []);
    await service.refresh();
    const next = service.snapshot();
    assert.notEqual(next.accountScope, initial);
    assert.deepEqual(
        next.sessions.map(({ id, title }) => [id, title]),
        [[first, "next"]],
    );
    assert.deepEqual(next.recoveringSessions, []);
});

test("a repeated discovery cursor preserves read cards and reports the scan as incomplete", async (testContext) => {
    const { native, service } = fixture(testContext);
    const requested: (string | null)[] = [];
    native.list = (_host, { archived, cursor }) => {
        if (archived) return { data: [], nextCursor: null };
        requested.push(cursor);
        return { data: [row(cursor === null ? first : second)], nextCursor: "repeat" };
    };
    await service.refresh();
    const { sessions, health } = service.snapshot();
    assert.deepEqual(requested, [null, "repeat"]);
    assert.deepEqual(
        sessions.map(({ id }) => id),
        [first, second],
    );
    assert.equal(health.scanComplete, false);
    assert.equal(health.runtimeVerified, false);
    assert.equal(health.error, serviceHostIssue.cursor);
});

test("historical read failures rotate and old interrupted turns do not change native placement", async (testContext) => {
    const { desktop, native, service, records, settings } = fixture(testContext);
    settings.historyPerPoll = 1;
    const attempts: ThreadId[] = [];
    const active = "00000000-0000-4000-8000-000000000013" as ThreadId;
    records[second] = { note: "人工备注", manual: true, version: 9, inputVersion: 5 };
    native.list = (_host, { archived }) => ({
        data: archived
            ? []
            : [row(first), row(second), row(active, { status: { type: "active" } })],
        nextCursor: null,
    });
    native.read = (_host, id) => row(id);
    native.history = (id) => {
        attempts.push(id);
        if (id === first) throw new Error("fixture history unavailable");
        if (id === second) return [{ id: "old", status: "interrupted", completedAt: 2, items: [] }];
        return [];
    };
    await service.refresh();
    assert.deepEqual(attempts, [active, first]);
    const byId = (id: ThreadId) => service.snapshot().sessions.find((card) => card.id === id);
    assert.ok(unclassifiedCard(service.snapshot(), first).canArchive);
    assert.equal(service.snapshot().health.runtimeVerified, true);
    assert.equal(service.snapshot().health.historyError, serviceDetailWire.history(1));
    await service.refresh();
    assert.deepEqual(attempts, [active, first, active, first, second, second]);
    assert.ok(unclassifiedCard(service.snapshot(), second).canArchive);
    assert.equal(records[first], undefined);
    desktop.receive({
        type: "codex-app-server-connection-changed",
        hostId: localHostId,
        state: "disconnected",
    });
    await service.refresh();
    assert.equal(byId(second), undefined);
    assert.equal(records[second]?.note, "人工备注");
    assert.equal(records[second]?.version, 9);
    assert.equal(service.snapshot().health.runtimeVerified, false);
});

test("recent observation counts only writable sessions and keeps dirty sessions ahead of history", async (testContext) => {
    const { native, records, service, settings } = fixture(testContext);
    await service.refresh();
    const ids = Array.from(
        { length: 19 },
        (_, index) => `00000000-0000-4000-8000-${String(index + 31).padStart(12, "0")}` as ThreadId,
    );
    const [, ...writable] = ids;
    const [later, running, deferred, dirty] = writable.slice(12);
    assert.ok(later && running && deferred && dirty);
    settings.writableThreadIds = writable;
    settings.historyPerPoll = 1;
    const unchanged = { note: "", version: 1, inputVersion: 0 };
    records[deferred] = { ...unchanged, deferred: { sectionVersion: "old", reason: "fixture" } };
    const now = Date.now() / 1000;
    native.list = (_host, { archived }) => ({
        data: archived
            ? []
            : ids.map((id, index) =>
                  row(id, {
                      updatedAt: index <= 13 ? now : 1,
                      status: { type: id === running ? "active" : "notLoaded" },
                  }),
              ),
        nextCursor: null,
    });
    const observed: ThreadId[] = [];
    native.history = (id) => {
        observed.push(id);
        return [];
    };
    service.notice(localHostId, dirty);
    await service.refresh();
    assert.deepEqual(observed, [running, ...writable.slice(0, 12), dirty, later]);
    assert.equal(records[deferred]?.deferred?.reason, "fixture");
});

test("a verified historical answer can be previewed without moving or writing a task", async (testContext) => {
    const { native, service, records, hostRecord } = fixture(testContext);
    native.read = (_host, id) => row(id);
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(first)],
        nextCursor: null,
    });
    native.history = () => [
        {
            id: "old-answer",
            status: "completed",
            completedAt: 1,
            items: [{ id: "done", type: "agentMessage", phase: "final_answer", text: "完成" }],
        },
    ];
    await service.refresh();
    const card = service.snapshot().sessions[0];
    assert.equal(card?.state, "review");
    assert.equal(card?.manual, false);
    assert.equal(card?.previewTurnId, "old-answer");
    assert.equal(card.archiveTurnId, "old-answer");
    assert.deepEqual(await service.request("/api/preview-reply", { id: first }), {
        turnId: "old-answer",
        html: "<p>完成</p>\n",
        inProgress: false,
    });
    assert.equal(hostRecord(first), undefined);
    assert.equal(records[first]?.phaseKey, undefined);
    await service.refresh();
    assert.equal(service.snapshot().sessions[0]?.version, card?.version);
});

test("a paginated scan retains concurrent confirmed writes and leaves other missing cards read-only", async (testContext) => {
    const { native, service } = fixture(testContext);
    const before = row(first);
    native.history = () => [];
    native.read = () => row(first, { name: "confirmed readback", updatedAt: 2 });
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [before, row(second)],
        nextCursor: null,
    });
    await service.refresh();
    const find = (id: ThreadId) => service.snapshot().sessions.find((card) => card.id === id);
    const card = find(first);
    assert.ok(card);
    const requested = deferred<void>();
    const release = deferred<void>();
    native.list = async (_host, { archived, cursor }) => {
        if (archived) return { data: [], nextCursor: null };
        if (cursor === null) return { data: [before], nextCursor: "next" };
        requested.resolve();
        await release.promise;
        return { data: [], nextCursor: null };
    };
    const refreshing = service.refresh();
    try {
        await requested.promise;
        const { id, version, inputVersion, sectionVersion } = card;
        await service.update({
            id,
            version,
            inputVersion,
            sectionVersion,
            intent: "save-note",
            note: "saved",
        });
    } finally {
        release.resolve();
        await refreshing;
    }
    assert.equal(find(first)?.title, "confirmed readback");
    assert.equal(find(first)?.note, "saved");
    assert.equal(find(first)?.presence, "present");
    assert.equal(find(second), undefined);
    assert.ok(service.snapshot().recoveringSessions.some((row) => row.id === second));
    await assert.rejects(service.request("/api/open", { id: second }), {
        message: serviceHostIssue.origin,
    });
});

test("an incomplete discovery retains partial discoveries and leaves missing cards read-only", async (testContext) => {
    const { native, service, records } = fixture(testContext, 1);
    records[first] = { note: "保留备注", version: 4, inputVersion: 3 };
    native.list = (_host, { archived }) => ({
        data: archived ? [] : [row(first)],
        nextCursor: null,
    });
    await service.refresh();
    native.list = (_host, { archived }) =>
        archived ? { data: [], nextCursor: null } : { data: [row(second)], nextCursor: "more" };
    await service.refresh();
    const { sessions, health } = service.snapshot();
    assert.equal(health.connected, true);
    assert.equal(health.scanComplete, false);
    assert.equal(health.runtimeVerified, false);
    assert.equal(health.error, serviceDetailWire.pages(1));
    const missing = sessions.find(({ id }) => id === first);
    const discovered = sessions.find(({ id }) => id === second);
    assert.equal(discovered?.readOnly, false);
    assert.equal(missing, undefined);
    assert.ok(service.snapshot().recoveringSessions.some((row) => row.id === first));
    assert.equal(records[first].note, "保留备注");
    assert.equal(records[first].version, 4);
    await assert.rejects(service.request("/api/open", { id: first }), {
        message: serviceHostIssue.origin,
    });
});

test("a returning remote client cannot re-expose cached sessions until successful discovery", async (testContext) => {
    const { native, service, desktop } = fixture(testContext);
    const remote = hostId(remoteName);
    assert.ok(remote);
    const remoteCard = () => service.snapshot().sessions.find(({ hostId }) => hostId === remote);
    let archived = false;
    let broken = false;
    native.hosts.push(remoteName);
    native.list = (host, args) => {
        if (host === remote && broken) throw new Error("list unavailable");
        return {
            data: host === remote && args.archived === archived ? [row(first)] : [],
            nextCursor: null,
        };
    };
    await service.refresh();
    const old = desktop.capture(remote);
    assert.equal(remoteCard()?.readOnly, false);
    native.hosts.pop();
    await service.refresh();
    assert.equal(remoteCard(), undefined);
    assert.equal(
        service.snapshot().health.remoteConnections.find(({ hostId }) => hostId === remote)
            ?.connected,
        false,
    );
    native.hosts.push(remoteName);
    broken = true;
    await service.refresh();
    assert.equal(remoteCard(), undefined);
    assert.deepEqual(service.snapshot().recoveringSessions, []);
    assert.deepEqual(service.snapshot().archivedSessions, []);
    await assert.rejects(service.request("/api/open", { id: encodeCardId(remote, first) }));
    assert.throws(() => desktop.assertCurrent(old), { message: nativeConnectionIssue.refresh });
    broken = false;
    await service.refresh();
    assert.equal(remoteCard()?.readOnly, false);
    archived = true;
    await service.refresh();
    assert.equal(remoteCard()?.archived, true);
    assert.equal(remoteCard()?.canOpen, true);
    assert.equal(remoteCard()?.readOnly, true);
    assert.equal(remoteCard()?.sessionLink, undefined);
    native.hosts.pop();
    await service.refresh();
    assert.equal(remoteCard(), undefined);
    assert.deepEqual(service.snapshot().archivedSessions, []);
});

test("one malformed Codex row cannot end a page or authorize a damaged summary", async (context) => {
    const { native, service, settings } = fixture(context);
    settings.taskState = "host";
    await mkdir(join(await taskFilesFixture(context, native), "one"));
    native.history = () => [];
    const entry = (id: ThreadId) => row(id, { status: { type: "idle" } });
    native.read = (_host, id) => entry(id);
    const pages: unknown[][] = [
        [null, entry(first)],
        [{ ...entry(second), status: null }, entry(vscode)],
    ];
    native.list = (_host, { archived, cursor }) => ({
        data: (archived ? [] : pages[cursor ? 1 : 0]) as Thread[],
        nextCursor: archived || cursor ? null : "tail",
    });
    await service.refresh();
    const { sessions, recoveringSessions, health } = service.snapshot();
    assert.deepEqual(sessions.map(({ id }) => id).sort(), [first, vscode]);
    assert.deepEqual(
        recoveringSessions.map(({ id }) => id),
        [second],
    );
    assert.equal(health.scanComplete, false);
    assert.equal(health.error, serviceHostIssue.activeDirectory);
    await assert.rejects(service.request("/api/open", { id: second }));
    pages[0] = [entry(vscode), entry(second)];
    pages[1] = [entry(first), entry(second)];
    await service.refresh();
    const ready = service.snapshot();
    assert.equal(ready.health.scanComplete, true);
    assert.deepEqual(ready.recoveringSessions, []);
    assert.deepEqual(ready.sessions.map(({ id }) => id).sort(), [first, second, vscode]);
});

test("the newer Codex summary wins when an updated thread moves across page boundaries", async (context) => {
    const { native, service } = fixture(context);
    const older = row(first, { name: "first page", updatedAt: 11 });
    const newer = row(first, { name: "changed", updatedAt: 15 });
    for (const reverse of [false, true]) {
        native.list = (_host, { archived, cursor }) => ({
            data: archived ? [] : [Boolean(cursor) === reverse ? older : newer],
            nextCursor: archived || cursor ? null : "tail",
        });
        await service.refresh();
        assert.deepEqual(
            service.snapshot().sessions.map((card) => card.title),
            ["changed"],
        );
    }
});

for (const host of [localHostId, remoteName]) {
    test(`a weak observer on ${host} cannot end a turn held by a second process`, async (context) => {
        let now = Date.now();
        context.mock.method(Date, "now", () => now);
        const writer = fixture(context);
        const reader = fixture(context);
        const directory = await taskFilesFixture(context, writer.native);
        const home = join(directory, "one");
        await mkdir(home);
        const thread = row(first, { status: { type: "active" }, updatedAt: Date.now() / 1000 });
        const turn: Turn = {
            id: "held",
            status: "inProgress",
            items: [{ type: "userMessage", id: "message" }],
        };
        let writes = 0;
        writer.native.list = (_host, { archived }) => ({
            data: archived ? [] : [thread],
            nextCursor: null,
        });
        writer.native.read = () => thread;
        writer.native.history = () => [turn];
        writer.native.archive = () => {
            writes++;
        };
        writer.settings.taskState = reader.settings.taskState = "host";
        await writer.service.refresh();
        const [running] = writer.service.snapshot().sessions;
        assert(running && running.state === "in_progress");
        const saved = await writer.service.update({
            ...archiveClick(running),
            intent: "save-note",
            note: "keep",
        });
        assert.equal(saved.session.version, 1);
        const observation = row(first, { updatedAt: thread.updatedAt });
        Object.assign(reader.native, writer.native, { hosts: [host] });
        reader.native.read = () => observation;
        reader.native.list = (_host, { archived }) => ({
            data: archived ? [] : [observation],
            nextCursor: null,
        });
        reader.native.history = () => [
            { ...turn, status: turn.status === "inProgress" ? "interrupted" : turn.status },
        ];
        for (const type of ["notLoaded", "idle"]) {
            observation.status = { type };
            await reader.service.refresh();
            const snapshot = reader.service.snapshot();
            const id = encodeCardId(host, first);
            assert.equal(snapshot.sessions.length, 1);
            const current = unclassifiedCard(snapshot, id);
            assert.equal(current.note, "keep");
            assert.equal(current.version, saved.session.version);
            assert.ok(current.canArchive);
            await assert.rejects(
                reader.service.update({ ...archiveClick(current), intent: "defer" }),
            );
            await assert.rejects(
                reader.service.update({ ...archiveClick(running), id, intent: "defer" }),
            );
            await assert.rejects(
                reader.service.request("/api/archive", { ...archiveClick(running), id }),
            );
            assert.equal(writes, 0);
        }
        const store = (await readdir(home)).find((name) => name.startsWith("enhancer-tasks-v2-"));
        assert(store);
        const versions = async () =>
            (await readdir(join(home, store)))
                .filter((name) => name.startsWith(first) && name.endsWith(".json"))
                .sort();
        assert.deepEqual(await versions(), [`${first}.1.json`]);
        turn.status = "completed";
        thread.status = { type: "idle" };
        writer.service.notice(localHostId, first);
        await writer.service.refresh();
        now += 32000;
        await reader.service.refresh();
        for (const { service } of [reader, writer]) {
            const [finished] = service.snapshot().sessions;
            assert(finished && finished.canArchive && finished.canDefer);
            assert.equal(finished.state, "review");
        }
        assert.deepEqual(await versions(), [`${first}.1.json`]);
        const current = availableCard(writer.service.snapshot(), first);
        await writer.service.update({ ...archiveClick(current), intent: "defer" });
        assert.equal((await versions()).length, 2);
        const final = JSON.parse(await readFile(join(home, store, `${first}.2.json`), "utf8"));
        assert.equal(final.session.execution.turnId, turn.id);
        assert.equal(final.session.execution.state, "review");
        assert.equal(final.session.note, "keep");
        assert.equal(final.session.decision, "defer");
    });
}

test("deferral requires confirmed system failure while archive uses native approval", async (context) => {
    const { native, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const { writes, archivedThreads } = archiveFixture(native);
    const thread = row(second, { status: { type: "systemError" }, updatedAt: Date.now() / 1000 });
    native.list = (_host, { archived }) => ({
        data: archivedThreads.has(second) === archived ? [thread] : [],
        nextCursor: null,
    });
    native.read = () => thread;
    const turn: Turn = { id: "error", status: "inProgress", items: [] };
    native.history = () => [turn];
    await service.refresh();
    const [busy] = service.snapshot().sessions;
    assert(busy && busy.canArchive && !busy.canDefer);
    turn.status = "failed";
    service.notice(localHostId, second);
    await service.refresh();
    assert.equal(
        service.snapshot().sessions.some((card) => card.canDefer),
        false,
    );
    native.timeline = () => [
        { type: "turnCompleted", turnId: turn.id, status: "failed", position: 1 },
    ];
    service.notice(localHostId, second);
    await service.refresh();
    const [failed] = service.snapshot().sessions;
    assert(failed && failed.state === "blocked" && failed.canArchive && failed.canDefer);
    const { session } = await service.update({ ...archiveClick(failed), intent: "defer" });
    assert.equal(session.state, "deferred");
    await service.request("/api/archive", archiveClick(session));
    assert.deepEqual(writes, [second]);
    assert(archivedThreads.has(second));
});

test("healthy SSH refresh never publishes temporary recovery while rechecking 33 sessions", {
    timeout: 15000,
}, async (context) => {
    const { native, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await Promise.all(["one", "other"].map((name) => mkdir(join(directory, name))));
    Object.assign(settings, { taskState: "host", pageSize: 100, historyPerPoll: 20 });
    native.hosts.push(independentHost);
    const rows = Array.from({ length: 33 }, () =>
        row(crypto.randomUUID() as ThreadId, {
            status: { type: "idle" },
            updatedAt: Date.now() / 1000,
        }),
    );
    const archive = deferred<void>(),
        resume = deferred<void>(),
        inspect = deferred<void>(),
        finish = deferred<void>();
    let pending = false;
    native.list = async (host, { archived, includedThreadIds }) => {
        if (archived && pending && host === independentHost) {
            archive.resolve();
            await resume.promise;
        }
        const visible = host === independentHost ? rows.slice(2) : rows.slice(0, 2);
        return {
            data: archived
                ? []
                : visible.filter((t) => !includedThreadIds || includedThreadIds.includes(t.id)),
            nextCursor: null,
        };
    };
    native.read = async (host, id) => {
        if (pending && host === independentHost) {
            inspect.resolve();
            await finish.promise;
        }
        const thread = rows.find((t) => t.id === id);
        assert(thread);
        return thread;
    };
    native.history = (id) => [
        { id: `turn-${id}`, status: "completed", items: [{ id: "input", type: "userMessage" }] },
    ];
    for (let i = 0; i < 3; i++) await service.refresh();
    const samples: number[][] = [];
    const sample = ({ sessions, recoveringSessions }: ReturnType<typeof service.snapshot>) =>
        samples.push([sessions.length, recoveringSessions.length]);
    sample(service.snapshot());
    const unsubscribe = service.subscribe(sample);
    pending = true;
    const refresh = service.request("/api/refresh", {});
    await archive.promise;
    sample(await service.desktopSnapshot());
    resume.resolve();
    await inspect.promise;
    sample(await service.desktopSnapshot());
    finish.resolve();
    await refresh;
    unsubscribe();
    sample(service.snapshot());
    assert.deepEqual(
        samples,
        samples.map(() => [33, 0]),
    );
});

test("a scoped stop receipt does not end a turn without a durable boundary", async (context) => {
    const { native, desktop, service, settings } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    await mkdir(join(directory, "one"));
    settings.taskState = "host";
    const thread = row(first, { status: { type: "active" }, updatedAt: Date.now() / 1000 });
    const turn: Turn = { id: "target", status: "inProgress", items: [] };
    native.list = (_host, { archived }) => ({ data: archived ? [] : [thread], nextCursor: null });
    native.read = () => thread;
    native.history = () => [turn];
    await service.refresh();
    service.stopReceipt(desktop.capture(localHostId), first, turn.id);
    thread.status = { type: "idle" };
    turn.status = "interrupted";
    await service.refresh();
    const waiting = unclassifiedCard(service.snapshot(), first);
    assert.equal(waiting.version, 0);
    native.timeline = () => [
        { type: "turnCompleted", turnId: turn.id, status: turn.status, position: 2 },
    ];
    service.notice(localHostId, first);
    await service.refresh();
    const [card] = service.snapshot().sessions;
    assert(card && card.state === "review" && card.canArchive && card.canDefer);
    assert.equal(card.reason, cloudIssue.stopped);
    assert.equal(card.version, 1);
    const evidence = join(
        directory,
        "one",
        `enhancer-tasks-v2-${card.accountScope}`,
        `${first}.1.json`,
    );
    assert.equal(
        JSON.parse(await readFile(evidence, "utf8")).session.execution.termination,
        "user-stop",
    );
    await service.refresh();
    assert.equal(availableCard(service.snapshot(), first).version, 1);
    const reopened = fixture(context);
    Object.assign(reopened.native, native);
    reopened.settings.taskState = "host";
    await reopened.service.refresh();
    const stopped = availableCard(reopened.service.snapshot(), first);
    assert.equal(stopped.state, "review");
    assert.equal(stopped.version, 1);
    assert.equal(stopped.reason, cloudIssue.stopped);
});

for (const [host, version, inputVersion, tail, manual] of [
    [localHostId, 2, 2, false, false],
    [remoteName, 8, 7, false, false],
    [remoteName, 7, 6, true, false],
    [localHostId, 4, 1, true, true],
] as const) {
    test(`an older false interruption at v${version} needs the same input, official branch and durable completion`, async (context) => {
        const { settings, native, service } = fixture(context);
        const home = join(await taskFilesFixture(context, native), "one");
        await mkdir(home);
        settings.taskState = "host";
        native.hosts = [host];
        const turn: Turn = {
            id: "history",
            status: "completed",
            items: [{ id: "message", type: "userMessage" }],
        };
        const thread = { ...row(first, { status: { type: "notLoaded" } }), sessionId: second };
        const scope = createHash("sha256")
            .update(JSON.stringify(["account", "user"]))
            .digest("hex");
        const store = join(home, `enhancer-tasks-v2-${scope}`);
        await mkdir(store);
        await writeFile(join(store, "identity"), crypto.randomUUID());
        const path = (n: number) => join(store, `${first}.${n}.json`);
        const key = JSON.stringify([turn.id, "blocked", []]);
        const inputKey = JSON.stringify([turn.id, ["message"]]);
        const record: CardRecord = {
            note: "keep",
            inputVersion,
            inputKey,
            manual,
            version,
            phaseKey: key,
            execution: {
                key,
                turnId: turn.id,
                at: 9,
                terminal: true,
                state: "blocked",
                reason: "本轮执行已中断，原因尚未核实。",
            },
            ...(manual && {
                decision: "defer",
                deferred: { reason: "keep", sectionVersion: "old" },
            }),
        };
        const original = JSON.stringify({
            operation: crypto.randomUUID(),
            record,
            confirmedAt: 10,
        });
        await writeFile(path(version), original);
        native.list = (_host, { archived }) => ({
            data: archived ? [] : [thread],
            nextCursor: null,
        });
        native.read = () => thread;
        native.history = () => [turn];
        const boundary = {
            type: "turnCompleted",
            turnId: turn.id,
            status: "completed",
            position: 10,
        };
        const refresh = async () => {
            service.notice(hostId(host) ?? localHostId, first);
            await service.refresh();
        };
        const id = encodeCardId(host, first);
        const unresolved = async () => {
            await refresh();
            assert.equal(unclassifiedCard(service.snapshot(), id).version, version);
            assert.equal(await readFile(path(version), "utf8"), original);
            await assert.rejects(readFile(path(version + 1)), { code: "ENOENT" });
        };
        await unresolved();
        native.timeline = () => [{ ...boundary, turnId: "other" }];
        await unresolved();
        native.timeline = () => [boundary];
        turn.items = [{ type: "userMessage", id: "changed" }];
        await unresolved();
        turn.items = [{ type: "userMessage", id: "message" }];
        native.timelinePage = () => {
            throw Object.assign(new Error("unsupported"), { code: -32601 });
        };
        await unresolved();
        delete native.timelinePage;
        native.timeline = () => [{ ...boundary, status: "failed" }];
        await unresolved();
        native.timeline = () => [boundary];
        if (tail)
            native.timelinePage = ({ cursor }) =>
                cursor
                    ? { data: [boundary], nextCursor: null }
                    : {
                          data: [
                              {
                                  type: "item",
                                  item: { type: "commandExecution" },
                                  turnId: turn.id,
                                  position: 11,
                              },
                          ],
                          nextCursor: "older",
                      };
        await refresh();
        await refresh();
        const [card] = service.snapshot().sessions;
        assert(card);
        assert.equal(card.state, manual ? "deferred" : "review");
        assert.equal(card.version, version);
        assert.equal(card.note, "keep");
        assert(card.canArchive);
        assert.equal(card.automaticState, "review");
        assert.equal(card.manual, manual);
        assert.equal(card.deferReason, manual ? "keep" : undefined);
        await assert.rejects(readFile(path(version + 1)), { code: "ENOENT" });
        await service.update({ ...archiveClick(card), intent: "defer" });
        const saved = JSON.parse(await readFile(path(version + 1), "utf8"));
        assert.equal(saved.schemaVersion, 2);
        assert.equal(saved.record, undefined);
        assert.equal(saved.session.execution.termination, "completed");
        assert.equal(saved.session.inputVersion, inputVersion);
        assert.equal(saved.session.inputKey, inputKey);
        assert.equal(saved.session.execution.observedOn.thread, first);
        assert.equal(saved.session.execution.observedOn.scope, scope);
        assert.equal(saved.session.execution.observedOn.route, host);
        assert.equal(saved.session.manual, true);
        assert.equal(saved.session.deferred?.reason, manual ? "keep" : undefined);
        assert.equal(await readFile(path(version), "utf8"), original);
    });
}

test("stable turns skip six polling ticks but same-second missed turns get an independent tail check", async (context) => {
    const { native, service } = fixture(context);
    let now = Date.now();
    context.mock.method(Date, "now", () => now);
    const thread = row(first, { updatedAt: now / 1000, status: { type: "idle" } });
    native.list = (_host, { archived }) => ({ data: archived ? [] : [thread], nextCursor: null });
    native.read = async () => thread;
    const turns: Turn[] = [
        { id: "a", status: "completed", completedAt: 1, items: [{ type: "userMessage", id: "a" }] },
    ];
    let reads = 0;
    native.history = () => {
        reads++;
        return turns;
    };
    await service.refresh();
    assert.equal(service.snapshot().sessions[0]?.state, "review");
    reads = 0;
    for (let i = 0; i < 6; i++) {
        now += 4000;
        await service.refresh();
    }
    assert.equal(reads, 0);
    turns.unshift({
        id: "b",
        status: "completed",
        completedAt: 1,
        items: [{ type: "userMessage", id: "b" }],
    });
    const prior = availableCard(service.snapshot(), first);
    now += 6000;
    await service.refresh();
    assert(reads > 0);
    const latest = availableCard(service.snapshot(), first);
    assert.equal(latest.version, prior.version);
    assert.equal(latest.inputVersion, prior.inputVersion + 1);
    assert.equal(latest.archiveTurnId, "b");
    assert.notEqual(latest.sectionVersion, prior.sectionVersion);
    reads = 0;
    await service.request("/api/refresh", {});
    assert(reads > 0);
    reads = 0;
    thread.path = "other-history";
    await service.refresh();
    assert(reads > 0);
});

test("native wakes coalesce by thread, keep changes during reads and never scan a healthy neighbour", {
    timeout: 5000,
}, async (context) => {
    const { service, native } = fixture(context);
    const now = Date.now() / 1000;
    const rows = [first, second].map((id) => row(id, { updatedAt: now, status: { type: "idle" } }));
    const history: ThreadId[] = [];
    let listings = 0;
    native.list = (_host, { archived }) => {
        listings++;
        return { data: archived ? [] : rows, nextCursor: null };
    };
    const began = deferred<void>(),
        release = deferred<void>();
    let hold = false;
    native.read = async (_host, id) => {
        const thread = rows.find((r) => r.id === id);
        assert(thread);
        if (hold) {
            hold = false;
            began.resolve();
            await release.promise;
        }
        return thread;
    };
    const previous: Turn = {
        id: "a",
        status: "completed",
        items: [{ type: "userMessage", id: "one" }],
    };
    const turns = [previous];
    native.history = (id) => {
        history.push(id);
        return id === first ? turns : [previous];
    };
    await service.refresh();
    listings = history.length = 0;
    const updates: string[] = [];
    context.after(
        service.subscribe((snapshot) => {
            const card = snapshot.sessions.find((c) => c.id === first);
            if (card?.state) updates.push(card.state);
        }),
    );
    await service.reconcile(true);
    await service.request("/api/sessions");
    assert.equal(history.length, 0);
    assert.equal(updates.length, 1);
    hold = true;
    for (let i = 0; i < 12; i++) service.notice(localHostId, first);
    const firstPass = service.reconcile();
    await began.promise;
    service.notice(localHostId, first);
    const pending = service.reconcile();
    release.resolve();
    await Promise.all([firstPass, pending]);
    assert.deepEqual(history, [first, first, first, first]);
    assert.equal(updates.length, 1);
    const next: Turn = {
        id: "b",
        status: "inProgress",
        items: [{ type: "userMessage", id: "two" }],
    };
    turns.unshift(next);
    const active = rows[0];
    assert(active);
    for (const activeFlags of [[], ["waitingOnApproval"], [], ["waitingOnUserInput"], []]) {
        active.status = { type: "active", activeFlags };
        service.notice(localHostId, first);
        await service.reconcile();
        assert.equal(updates.at(-1), activeFlags.length ? "blocked" : "in_progress");
    }
    active.status = { type: "idle" };
    next.status = "completed";
    service.notice(localHostId, first);
    await service.reconcile();
    assert.equal(updates.at(-1), "review");
    assert(!history.includes(second));
    assert.equal(listings, 0);
});

test("persistent exec sessions require matching directory and history while internal rows stay out", async (context) => {
    const { service, native, settings } = fixture(context);
    settings.pageSize = 50;
    const thread = row(first, {
        source: "exec",
        status: { type: "idle" },
        path: "/fixture/exec",
        sessionId: "branch",
    });
    const other = row(second, { source: "exec", status: { type: "idle" }, path: "/fixture/other" });
    const privateRow = row(crypto.randomUUID() as ThreadId, { source: "exec", ephemeral: true });
    const unknown = row(crypto.randomUUID() as ThreadId, { source: { custom: "unknown" } });
    const attached = row(crypto.randomUUID() as ThreadId, {
        source: "exec",
        attachedToThreadId: first,
    });
    native.list = (_host, p) => ({
        data:
            p.archived || !p.sourceKinds.includes("exec")
                ? []
                : [thread, other, privateRow, unknown, attached],
        nextCursor: null,
    });
    native.read = (_host, id) => (id === first ? thread : { ...other, ephemeral: true });
    native.history = () => [
        { id: "one", status: "completed", items: [{ type: "userMessage", id: "m" }] },
    ];
    await service.refresh();
    const snapshot = service.snapshot();
    assert.deepEqual(
        snapshot.sessions.map((c) => c.id),
        [first],
    );
    const card = snapshot.sessions[0];
    assert(card?.canArchive && !card.readOnly);
    assert.deepEqual(
        snapshot.recoveringSessions.map((c) => c.id),
        [second],
    );
    const saved = await service.update({ ...archiveClick(card), intent: "defer" });
    assert.equal(saved.session.state, "deferred");
    native.read = () => ({ ...thread, path: "/fixture/different" });
    service.notice(localHostId, first);
    await service.reconcile();
    assert.deepEqual(service.snapshot().sessions, []);
    await assert.rejects(service.request("/api/open", { id: first }));
});

test("ordinary session lifecycle survives removal of the retired todo service", async (context) => {
    const { service, native } = fixture(context);
    const root = await taskFilesFixture(context, native),
        home = join(root, "one");
    await mkdir(home);
    const { writes } = archiveFixture(native);
    native.history = () => [
        { id: "done", status: "completed", items: [{ type: "userMessage", id: "initial" }] },
    ];
    const files = native.files;
    assert(files);
    const access: string[] = [];
    native.files = async (method, params, route) => {
        if (JSON.stringify(params).includes("enhancer-todos-v1-")) access.push(method);
        return files(method, params, route);
    };
    await service.refresh();
    const card = () => {
        const row = service.snapshot().sessions.find((x) => x.id === second);
        assert(row);
        return row;
    };
    for (const endpoint of ["open", "options", "run", "delete", "delete-status", "reconcile"])
        await assert.rejects(service.request(`/api/todo/${endpoint}`, {}), {
            message: serviceArchiveIssue.retired,
        });
    await assert.rejects(
        service.request("/api/column-sort", {
            state: "todo",
            field: "updated_at",
            direction: "asc",
            version: 0,
        }),
    );
    for (const path of ["/api/sessions", "/api/refresh"]) {
        const snapshot = (await service.request(path, {})) as object;
        assert(!Object.keys(snapshot).some((key) => /^todo/i.test(key)));
    }
    const applied = await service.update({ ...archiveClick(card()), intent: "defer" });
    assert.equal(applied.session.state, "deferred");
    await service.update({ ...archiveClick(card()), intent: "resume-automatic" });
    await service.request("/api/archive", archiveClick(card()));
    assert.deepEqual(writes, [second]);
    assert.deepEqual(access, []);
    assert.deepEqual(await readdir(home), [`enhancer-tasks-v2-${service.snapshot().accountScope}`]);
});

test("a one-item cold budget drains unseen histories before the next directory sweep", async (context) => {
    const { native, settings, service } = fixture(context);
    settings.historyPerPoll = 1;
    settings.pageSize = 20;
    const rows = Array.from({ length: 4 }, () => row(crypto.randomUUID() as ThreadId));
    let pages = 0;
    native.list = (_, args) => {
        pages++;
        return { data: args.archived ? [] : rows, nextCursor: null };
    };
    const reads: ThreadId[] = [];
    native.history = (id) => {
        reads.push(id);
        return [{ id: `t-${id}`, status: "completed", items: [{ type: "userMessage", id }] }];
    };
    native.read = (_, id) => row(id);
    await service.refresh();
    const verify = (count: number) => {
        const { sessions, recoveringSessions } = service.snapshot();
        assert.equal(sessions.length, 4);
        assert.equal(
            sessions.filter((card) => card.state === "review" && card.canDefer).length,
            count,
        );
        assert.equal(
            sessions.filter((card) => card.state === null && !card.canDefer).length,
            4 - count,
        );
        assert.ok(sessions.every((card) => card.canOpen && card.version === 0));
        assert.deepEqual(recoveringSessions, []);
    };
    verify(1);
    const initial = pages;
    for (const count of [2, 3, 4, 4]) {
        await service.reconcile(true);
        verify(count);
    }
    assert.equal(pages, initial);
    assert.deepEqual(
        [...new Set(reads)],
        rows.map((r) => r.id),
    );
});

function completedHistory(): Turn[] {
    return [{ id: "previous", status: "completed", items: [] }];
}

for (const status of ["idle", "notLoaded"]) {
    test(`an empty ${status} history keeps the session usable without certifying termination`, async (context) => {
        const { native, service } = fixture(context);
        const thread = row(first, { status: { type: status } });
        native.list = (_host, { archived }) => ({
            data: archived ? [] : [thread],
            nextCursor: null,
        });
        native.read = () => thread;
        await service.refresh();
        const [card] = service.snapshot().sessions;
        assert.ok(card?.canOpen && !card.readOnly);
        assert.equal(card.state, null);
        assert.ok(service.nativeSendTarget(localHostId, first));
        assert.equal(card.canDefer, false);
        assert.equal(card.canArchive, true);
        await assert.rejects(service.update({ ...archiveClick(card), intent: "defer" }), {
            message: serviceEditIssue.terminal,
        });
        assert.equal(service.snapshot().sessions[0]?.version, 0);
        thread.status = { type: "active" };
        native.history = () => [
            { id: "first", status: "inProgress", items: [{ id: "user", type: "userMessage" }] },
        ];
        service.notice(localHostId, first);
        await service.refresh();
        const started = service.snapshot().sessions[0];
        assert.equal(started?.state, "in_progress");
        assert.equal(started?.inputVersion, 1);
        assert.equal(started?.canArchive, true);
    });
}

for (const route of [localHostId, remoteName]) {
    test(`a known input without execution cannot become an empty ${route} session on restart`, async (context) => {
        const { native, service, desktop } = fixture(context);
        native.hosts = [route];
        const thread = row(first, { status: { type: "idle" } });
        native.list = (_host, { archived }) => ({
            data: archived ? [] : [thread],
            nextCursor: null,
        });
        native.read = () => thread;
        const store = createTaskStore(desktop);
        desktop.knownHosts();
        const target = await store.target(
            desktop.capture(hostId(route) ?? assert.fail()),
            createHash("sha256")
                .update(JSON.stringify(["account", "user"]))
                .digest("hex"),
            await desktop.context(),
        );
        const saved = {
            version: 1,
            inputVersion: 1,
            inputKey: JSON.stringify(["previous", ["user"]]),
            note: "keep",
        };
        await store.write(target, first, saved);
        for (const type of ["idle", "notLoaded"]) {
            thread.status = { type };
            await service.request("/api/refresh");
            const card = unclassifiedCard(service.snapshot(), encodeCardId(route, first));
            assert.equal(card.inputVersion, saved.inputVersion);
            assert.equal(card.note, "keep");
            assert.equal(
                service.nativeSendTarget(hostId(route) ?? assert.fail(), first),
                undefined,
            );
            assert.deepEqual(await store.read(target, first, 1), saved);
        }
        native.history = () => [
            { id: "previous", status: "completed", items: [{ id: "user", type: "userMessage" }] },
        ];
        await service.request("/api/refresh");
        const [card] = service.snapshot().sessions;
        assert.ok(card?.canDefer && card.canArchive && card.note === "keep");
    });
}

test("a missing newest page cannot expose a completed predecessor or certify an empty history", async (context) => {
    const { service, native } = fixture(context);
    const thread = row(first, { status: { type: "idle" } });
    native.read = () => thread;
    native.list = (_host, { archived }) => ({ data: archived ? [] : [thread], nextCursor: null });
    native.historyPage = ({ cursor }) =>
        cursor ? { data: completedHistory(), nextCursor: null } : { data: [], nextCursor: "older" };
    await service.refresh();
    const card = unclassifiedCard(service.snapshot(), first);
    assert.notEqual(card.archiveTurnId, "previous");
    assert.equal(service.nativeSendTarget(localHostId, first), undefined);
});

for (const action of ["defer", "resume-automatic", "archive", "archive-confirmation"] as const) {
    test(`a historical turn disappearing at ${action} cannot authorize an empty session`, async (context) => {
        const { service, native, hostRecord } = fixture(context);
        const { writes } = archiveFixture(native);
        await service.refresh();
        const card = service.snapshot().sessions.find((row) => row.id === second);
        assert.ok(card?.canArchive && card.canDefer);
        assert.equal(card.version, 0);
        assert.equal(hostRecord(second), undefined);
        native.read = (_host, id) => row(id, { status: { type: "idle" } });
        let reads = 0;
        native.history = () =>
            action === "archive-confirmation" && ++reads === 1 ? completedHistory() : [];
        const { turnId: _turnId, inputKey: _inputKey, ...legacy } = archiveClick(card);
        if (action === "defer" || action === "resume-automatic")
            await assert.rejects(service.update({ ...legacy, intent: action }), {
                message: action === "defer" ? serviceEditIssue.card : serviceEditIssue.currentTurn,
            });
        else {
            const result = (await service.request("/api/archive", legacy)) as {
                item: { status: string };
            };
            assert.equal(result.item.status, action === "archive" ? "rejected" : "newInput");
        }
        assert.deepEqual(writes, []);
        assert.equal(unclassifiedCard(service.snapshot(), second).version, card.version);
        assert.equal(hostRecord(second), undefined);
        assert.equal(service.nativeSendTarget(localHostId, second), undefined);
        native.history = completedHistory;
        await service.request("/api/refresh");
        const recovered = service.snapshot().sessions.find((row) => row.id === second);
        assert.ok(recovered?.canArchive && recovered.canDefer && !recovered.manual);
        assert.equal(recovered.version, card.version);
        assert.equal(recovered.state, "review");
        assert.equal(recovered.archiveTurnId, "previous");
        assert.equal(hostRecord(second), undefined);
    });
}

test("a directory event during a scan cannot be acknowledged by an older listing", {
    timeout: 5000,
}, async (context) => {
    const { service, native } = fixture(context);
    const started = deferred<void>();
    const proceed = deferred<void>();
    context.after(() => proceed.resolve());
    let hold = false;
    let visible = false;
    let listings = 0;
    const thread = row(first, { status: { type: "idle" }, updatedAt: Date.now() / 1000 });
    native.list = async (_host, { archived }) => {
        if (archived) return { data: [], nextCursor: null };
        listings++;
        const data = visible ? [thread] : [];
        if (hold) {
            hold = false;
            started.resolve();
            await proceed.promise;
        }
        return { data, nextCursor: null };
    };
    native.read = () => thread;
    native.history = () => [
        { id: "new", status: "completed", items: [{ type: "userMessage", id: "input" }] },
    ];
    await service.refresh();
    listings = 0;
    hold = true;
    const firstRead = service.refresh();
    await started.promise;
    visible = true;
    for (let i = 0; i < 10; i++) service.directoryChanged(localHostId);
    const followup = service.reconcile();
    proceed.resolve();
    await Promise.all([firstRead, followup]);
    await service.reconcile(true);
    assert.equal(listings, 2);
    assert.equal(service.snapshot().sessions[0]?.id, first);
});

test("an execution receipt copied to a different thread, ledger or account cannot authorize management", async (context) => {
    const { native, desktop, service } = fixture(context);
    const directory = await taskFilesFixture(context, native);
    const home = join(directory, "one");
    await mkdir(home);
    const thread = row(first, { status: { type: "idle" }, updatedAt: Date.now() / 1000 });
    native.list = (_host, { archived }) => ({ data: archived ? [] : [thread], nextCursor: null });
    native.read = () => thread;
    native.history = () => [
        { id: "closed", status: "completed", items: [{ type: "userMessage", id: "matched" }] },
    ];
    await service.refresh();
    const store = createTaskStore(desktop);
    const identity = await desktop.context();
    const scope = createHash("sha256")
        .update(JSON.stringify(["account", "user"]))
        .digest("hex");
    const target = await store.target(desktop.capture(localHostId), scope, identity);
    const current = availableCard(service.snapshot(), first);
    assert.equal(current.version, 0);
    await service.update({ ...archiveClick(current), intent: "defer" });
    const saved = await store.read(target, first, 1);
    assert.equal(saved.execution?.termination, "completed");
    const file = join(home, `enhancer-tasks-v2-${scope}`, `${first}.1.json`);
    const raw = await readFile(file, "utf8");
    await writeFile(join(dirname(file), `${second}.1.json`), raw);
    await assert.rejects(store.read(target, second, 1), { message: authorityIssue.evidence });
    for (const mismatch of [
        { scope: "b".repeat(64) },
        { ledger: crypto.randomUUID() },
        { visit: "" },
        { epoch: "" },
        { route: "" },
    ]) {
        const wrong = JSON.parse(raw);
        Object.assign(wrong.session.execution.observedOn, mismatch);
        await writeFile(file, JSON.stringify(wrong));
        await assert.rejects(store.read(target, first, 1), { message: authorityIssue.evidence });
    }
});

test("loss of the account during a read revokes the published visit before any replacement discovery", async (context) => {
    const { native, service, desktop } = fixture(context);
    const thread = row(first, { status: { type: "idle" }, updatedAt: Date.now() / 1000 });
    native.list = (_host, { archived }) => ({ data: archived ? [] : [thread], nextCursor: null });
    native.read = () => thread;
    native.history = () => [
        { id: "closed", status: "completed", items: [{ type: "userMessage", id: "known" }] },
    ];
    await service.refresh();
    const before = service.snapshot().sessions[0];
    assert(before?.canArchive);
    const receipts: ReturnType<typeof service.snapshot>[] = [];
    context.after(service.subscribe((current) => receipts.push(current)));
    const original = desktop.context;
    const pause = deferred<void>();
    const unavailable = new Error("account unavailable");
    desktop.context = async () => {
        await pause.promise;
        throw unavailable;
    };
    const reading = service.desktopSnapshot();
    const denied = assert.rejects(reading, (error) => error === unavailable);
    pause.resolve();
    await denied;
    assert.equal(service.accountScope(), undefined);
    const retired = receipts.at(-1);
    assert(retired && retired.accountScope === "");
    assert.deepEqual(retired.sessions, []);
    assert.deepEqual(retired.recoveringSessions, []);
    assert.deepEqual(retired.archivedSessions, []);
    assert.equal(retired.health.connected, false);
    assert.equal(service.nativeSendTarget(localHostId, first), undefined);
    desktop.context = original;
    await service.refresh();
    const restored = service.snapshot().sessions[0];
    assert(restored?.canArchive);
    assert.notEqual(restored.accessId, before.accessId);
    await assert.rejects(service.request("/api/archive", archiveClick(before)));
});

for (const mode of [
    "notice",
    "directory",
    "failed publication",
    "rollback after failure",
] as const) {
    test(`a confirmed turn waits for takeover readback before allowing new writes: ${mode}`, {
        timeout: 5000,
    }, async (context) => {
        const { service, native, hostRecord } = fixture(context);
        const completed: Turn = {
            id: "past",
            status: "completed",
            items: [{ type: "userMessage", id: "old" }],
        };
        const next: Turn = {
            id: "next",
            status: "inProgress",
            items: [{ type: "userMessage", id: "new" }],
        };
        let thread = row(first, { status: { type: "idle" }, updatedAt: Date.now() / 1000 });
        native.read = () => thread;
        native.list = (_, args) => ({ data: args.archived ? [] : [thread], nextCursor: null });
        native.history = () => [completed];
        await service.refresh();
        const original = service.snapshot().sessions[0];
        assert.ok(original?.canArchive && original.canDefer);
        const before = (
            await service.update({
                ...archiveClick(original),
                intent: "defer",
                note: "keep",
                deferReason: "later",
            })
        ).session;
        assert.equal(before.state, "deferred");
        assert.equal(before.version, 1);
        const saved = hostRecord(first);
        assert.equal(saved?.execution?.turnId, "past");
        assert.equal(saved?.decision, "defer");
        const fail = mode === "failed publication" || mode === "rollback after failure";
        const samples: number[] = [];
        const off = service.subscribe((view) => samples.push(view.recoveringSessions.length));
        context.after(off);
        const writing = deferred<void>();
        const release = deferred<void>();
        const files = native.files;
        assert.ok(files);
        native.files = async (method, args, host) => {
            if (
                method === "command/exec" &&
                (args as { command: string[] }).command.at(-1) === `${first}.2.json`
            ) {
                writing.resolve();
                await release.promise;
                if (fail) throw new Error("no write");
            }
            return files(method, args, host);
        };
        thread = { ...thread, status: { type: "active" } };
        native.history = () => [next, completed];
        service.notice(localHostId, first);
        const checking = mode === "directory" ? service.refresh() : service.reconcile();
        try {
            await writing.promise;
            const snapshot = await service.desktopSnapshot();
            const held = readOnlyCard(snapshot, first);
            assert.equal(held.state, "in_progress");
            assert.equal(held.note, "keep");
            assert.equal(held.archiveTurnId, "next");
            await verifyOpening(service, first, localHostId);
            assert.equal(service.nativeSendTarget(localHostId, first), undefined);
            assert.deepEqual(hostRecord(first), saved);
            await assert.rejects(
                service.update({ ...archiveClick(held), intent: "save-note", note: "race" }),
            );
        } finally {
            release.resolve();
            await checking;
        }
        if (fail) {
            const failed = readOnlyCard(service.snapshot(), first);
            assert.equal(failed.state, "in_progress");
            assert.equal(service.nativeSendTarget(localHostId, first), undefined);
            assert.deepEqual(hostRecord(first), saved);
            native.files = files;
            await assert.rejects(
                service.update({ ...archiveClick(failed), intent: "save-note", note: "stale" }),
            );
            if (mode === "rollback after failure") {
                thread = { ...thread, status: { type: "idle" } };
                native.history = () => [completed];
            }
            service.notice(localHostId, first);
            await service.refresh();
        }
        const current = availableCard(service.snapshot(), first);
        assert.equal(current.readOnly, false);
        assert.equal(current.state, mode === "rollback after failure" ? "review" : "in_progress");
        assert.equal(current.manual, false);
        assert.equal(hostRecord(first)?.version, 2);
        assert.equal(hostRecord(first)?.note, "keep");
        assert.equal(hostRecord(first)?.decision, undefined);
        assert.equal(Math.max(...samples), 0);
    });
}

for (const kind of ["waitingOnApproval", "waitingOnUserInput", "scheduled", "active"]) {
    test(`only interactive archive can confirm ${kind}, cancellation never writes`, async (context) => {
        const { native, service } = fixture(context);
        const { archivedThreads, writes } = archiveFixture(native);
        native.scheduled = kind === "scheduled";
        const current = row(second, {
            status: native.scheduled ? { type: "idle" } : { type: "active", activeFlags: [kind] },
        });
        native.list = (_host, { archived }) => ({
            data: archived === archivedThreads.has(second) ? [current] : [],
            nextCursor: null,
        });
        native.read = () => current;
        if (!native.scheduled)
            native.history = () => [{ id: "active", status: "inProgress", items: [] }];
        await service.refresh();
        const card = service.snapshot().sessions[0];
        assert(card?.canArchive);
        let prompts = 0;
        native.confirmArchive = async (id) => {
            assert.equal(id, second);
            return ++prompts === 2;
        };
        await service.request("/api/archive", { ...archiveClick(card), interactive: true });
        assert.equal(prompts, 0);
        await service.archiveBesideBoard(archiveClick(card), "drawer");
        assert.equal(prompts, 1);
        assert.deepEqual(writes, []);
        await service.requestRecentArchive("/api/archive", archiveClick(card), card.accountScope);
        assert.equal(prompts, 2);
        assert.deepEqual(writes, [second]);
    });
}

test("an empty native history permits explicit archive without manufacturing a terminal phase", async (context) => {
    const { native, service } = fixture(context);
    const { writes } = archiveFixture(native);
    native.history = () => [];
    await service.refresh();
    const card = service.snapshot().sessions[0];
    assert(card?.canArchive && !card.canDefer);
    await service.archiveBesideBoard(archiveClick(card), "board");
    assert.deepEqual(writes, [second]);
});

for (const host of [localHostId, remoteName]) {
    test(`${host} offers native archive for a verified directory target without turn access`, async (context) => {
        const { service, native, settings } = fixture(context);
        const directory = await taskFilesFixture(context, native);
        await mkdir(join(directory, "one"));
        settings.taskState = "host";
        native.hosts = [host];
        const { writes } = archiveFixture(native);
        let reads = 0;
        native.history = () => {
            reads++;
            throw new Error("turn unavailable");
        };
        await service.refresh();
        const session = unclassifiedCard(service.snapshot(), encodeCardId(host, second));
        assert.ok(session.canArchive);
        const before = reads;
        const result = await service.archiveBesideBoard(archiveClick(session), "board");
        assert.partialDeepStrictEqual(result, { item: { status: "archived" } });
        assert.deepEqual(writes, [second]);
        assert.equal(reads, before);
    });
}

for (const route of [localHostId, remoteName]) {
    test(`a failed takeover on ${route} holds only its verified shared ledger`, async (context) => {
        const { native, service } = fixture(context);
        const directory = await taskFilesFixture(context, native);
        const scope = createHash("sha256")
            .update(JSON.stringify(["account", "user"]))
            .digest("hex");
        for (const name of ["one", "other"]) {
            const ledger = join(directory, name, `enhancer-tasks-v2-${scope}`);
            await mkdir(ledger, { recursive: true });
            await writeFile(join(ledger, "identity"), crypto.randomUUID());
        }
        native.hosts = [remoteName, independentHost, localHostId];
        const completed: Turn = {
            id: "past",
            status: "completed",
            items: [{ type: "userMessage", id: "old" }],
        };
        const next: Turn = {
            id: "next",
            status: "inProgress",
            items: [{ type: "userMessage", id: "new" }],
        };
        const previous = row(first, { status: { type: "idle" }, updatedAt: Date.now() / 1000 });
        const active = row(first, {
            status: { type: "active" },
            updatedAt: previous.updatedAt + 1,
        });
        let started = false;
        const running = (host: string) => started && host === route;
        const thread = (host: string) => (running(host) ? active : previous);
        native.read = thread;
        native.list = (host, args) => ({
            data: args.archived ? [] : [thread(host)],
            nextCursor: null,
        });
        native.history = (_id, host) => (running(host) ? [next, completed] : [completed]);
        await service.refresh();
        const initial = availableCard(service.snapshot(), first);
        const { session } = await service.update({
            ...archiveClick(initial),
            intent: "defer",
            note: "retain",
            deferReason: "later",
        });
        assert.equal(session.state, "deferred");
        const files = native.files;
        assert.ok(files);
        const attempts: string[] = [];
        native.files = async (method, args, host) => {
            if (
                method === "command/exec" &&
                (args as { command: string[] }).command.at(-1) === `${first}.2.json`
            ) {
                attempts.push(host);
                throw new Error("unsent");
            }
            return files(method, args, host);
        };
        started = true;
        const source = hostId(route) ?? assert.fail();
        service.notice(source, first);
        await service.refresh();
        assert.deepEqual(attempts, [route]);
        const view = service.snapshot();
        assert.equal(view.sessions.length, 2);
        const other = availableCard(view, encodeCardId(independentHost, first));
        assert.ok(other.canDefer && other.canArchive && !other.readOnly);
        const held = readOnlyCard(view, first);
        assert.equal(held.state, "in_progress");
        assert.equal(held.note, "retain");
        assert.equal(held.version, 1);
        await verifyOpening(service, first, localHostId);
        assert.equal(service.nativeSendTarget(localHostId, first), undefined);
        native.files = files;
        await assert.rejects(
            service.update({ ...archiveClick(held), intent: "save-note", note: "unexpected" }),
        );
        started = false;
        service.notice(source, first);
        await service.refresh();
        const restored = availableCard(service.snapshot(), first);
        assert.equal(restored.state, "review");
        assert.equal(restored.version, 2);
        assert.equal(restored.note, "retain");
        assert.ok(restored.canDefer && restored.canArchive && !restored.readOnly);
    });
}
