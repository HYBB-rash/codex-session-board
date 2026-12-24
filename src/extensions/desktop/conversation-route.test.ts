import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { getLocale, readText, setLocale } from "../../i18n/core.js";
import { diagnosticText } from "../../i18n/diagnostics.js";
import { desktopAdapterIssue } from "../../i18n/wire/desktopAdapter.js";
import {
    boardLocalDraft,
    boardNewConversation,
    type ConversationRoute,
    type ConversationRouter,
    cloudDraftConversation,
    cloudDraftProject,
    navigateBesideBoard,
    observeConversationRoute,
    preserveBoardOnArchive,
    routeAnchor,
    watchWorkspaceRoute,
    workspaceRouteChanged,
    workspaceWatch,
} from "./conversation-route.js";

const target = {
    accountId: "account",
    userId: "user",
    hostId: "local",
    threadId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const pathname = `/local/${target.threadId}`;
type Listener = Parameters<NonNullable<ConversationRouter["subscribe"]>>[0];

function fixture(search = "") {
    let listener: Listener | undefined;
    let stopped = 0;
    const router: ConversationRouter = {
        state: { location: { pathname, search } },
        subscribe(callback) {
            listener = callback;
            return () => stopped++;
        },
    };
    return {
        router,
        emit: (state: Parameters<Listener>[0]) => listener?.(state),
        stopped: () => stopped,
    };
}

test("native navigation invalidates a reused conversation even when the router returns to it", () => {
    const { router, emit, stopped } = fixture("?hostId=local");
    const routes: ConversationRoute[] = [];
    const stop = observeConversationRoute(router, target, (route) => routes.push(route));
    emit({ location: { pathname, search: "?hostId=local&view=related" } });
    emit({ location: { pathname, search: "?hostId=remote-ssh-discovered%3Aother" } });
    emit({ location: { pathname, search: "" } });
    assert.deepEqual(routes, ["current", "changed"]);
    stop?.();
    stop?.();
    assert.equal(stopped(), 1);
});

test("the native conversation route uses the exact resolved host and reports lost identity", () => {
    const hostId = "remote-control:peer";
    const { router, emit } = fixture(`?hostId=${encodeURIComponent(hostId)}`);
    const routes: ConversationRoute[] = [];
    const stop = observeConversationRoute(router, { ...target, hostId }, (route) =>
        routes.push(route),
    );
    emit({});
    assert.deepEqual(routes, ["current", "unavailable"]);
    stop?.();
    assert.equal(observeConversationRoute({}, target, assert.fail), undefined);
});

test("a cloud overlay tracks its conversation and project independently of host routes", () => {
    const { router, emit } = fixture();
    const projectId = "g-p-conversation-project";
    const route = `/g/${projectId}/c/${target.threadId}`;
    router.state = { location: { pathname: route, search: "" } };
    const routes: ConversationRoute[] = [];
    const stop = observeConversationRoute(
        router,
        {
            accountId: target.accountId,
            userId: target.userId,
            cloud: true,
            threadId: target.threadId,
            projectId,
        },
        (state) => routes.push(state),
    );
    emit({ location: { pathname: route, search: "?model=example" } });
    emit({ location: { pathname, search: "" } });
    emit({ location: { pathname: route, search: "" } });
    assert.deepEqual(routes, ["current", "changed"]);
    stop?.();
});

function workspaceFixture(
    context: TestContext,
    search = "",
    initialPath = pathname,
    submittedCloudId?: Parameters<typeof watchWorkspaceRoute>[2],
    wide = true,
) {
    const id = "b0000000-0000-4000-8000-000000000001";
    const marker = new Map([[workspaceWatch, id]]);
    const draftAttributes = new Map<string, string>();
    const draft = {
        getAttribute: (key: string) => draftAttributes.get(key) ?? null,
        removeAttribute: (key: string) => draftAttributes.delete(key),
    };
    let draftOpen = false;
    let activeOpen: string | undefined;
    const anchor = {
        addEventListener() {},
        dispatchEvent() {},
        querySelector: (selector: string) =>
            draftOpen && selector === `[${boardNewConversation}]` ? draft : null,
        setAttribute: (key: string, value: string) => marker.set(key, value),
        getAttribute: (key: string) => marker.get(key) ?? null,
        hasAttribute: (key: string) => marker.has(key),
        removeAttribute: (key: string) => marker.delete(key),
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: {
            querySelector(selector: string) {
                if (activeOpen && selector === `[${routeAnchor}="${activeOpen}"]`) return anchor;
                return selector.includes(`="${id}"`) &&
                    (!selector.includes(":not(") || !marker.has(workspaceRouteChanged))
                    ? anchor
                    : null;
            },
        },
    });
    context.after(() => {
        if (original) Object.defineProperty(globalThis, "document", original);
        else Reflect.deleteProperty(globalThis, "document");
    });
    const { router, emit } = fixture(search);
    router.state = { location: { pathname: initialPath, search } };
    assert.equal(watchWorkspaceRoute(router, id, submittedCloudId, wide), true);
    return {
        id,
        emit,
        closed: () => marker.has(workspaceRouteChanged),
        setDraftOpen: (open: boolean) => {
            draftOpen = open;
        },
        setActiveOpen: (attempt: string) => {
            activeOpen = attempt;
        },
        bindLocalDraft(draftId: string) {
            draftOpen = true;
            marker.set(boardLocalDraft, draftId);
        },
        bindCloudDraft(conversation: string, project?: string) {
            draftOpen = true;
            draftAttributes.set(cloudDraftConversation, conversation);
            if (project) draftAttributes.set(cloudDraftProject, project);
        },
    };
}

const draftId = `client-new-thread:${target.threadId}`;
const pending = { pendingChatStart: true, submittedThreadId: draftId };

const projectId = `g-p-${"a".repeat(32)}`;
const projectRoute = `/g/${projectId}/c/${target.threadId}`;
const namedRoute = projectRoute.replace(projectId, `${projectId}-work-notes`);

test("the project name added by the client keeps only the same project and thread open", () => {
    for (const other of [
        namedRoute.replace(projectId, `g-p-${"b".repeat(32)}`),
        namedRoute.replace(projectId, `${projectId}f`),
        namedRoute.replace(target.threadId, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
        `/c/${target.threadId}`,
    ]) {
        const { router, emit } = fixture();
        router.state = { location: { pathname: namedRoute, search: "" } };
        const routes: ConversationRoute[] = [];
        const stop = observeConversationRoute(
            router,
            { ...target, cloud: true, projectId },
            (state) => routes.push(state),
        );
        emit({ location: { pathname: projectRoute, search: "" } });
        assert.deepEqual(routes, ["current"]);
        emit({ location: { pathname: other, search: "" } });
        assert.deepEqual(routes, ["current", "changed"]);
        stop?.();
    }
});

test("a native project slug replacement preserves the board without masking later navigation", async (context) => {
    const { id, emit, closed } = workspaceFixture(context);
    await navigateBesideBoard(id, projectRoute, () =>
        emit({ historyAction: "PUSH", location: { pathname: projectRoute, search: "" } }),
    );
    emit({ historyAction: "REPLACE", location: { pathname: namedRoute, search: "" } });
    assert.equal(closed(), false);
    emit({ historyAction: "PUSH", location: { pathname: projectRoute, search: "" } });
    assert.equal(closed(), true);
});

test("an assigned project draft accepts a named route but not another project", (context) => {
    const { bindCloudDraft, emit, closed } = workspaceFixture(context, "", "/");
    bindCloudDraft(target.threadId, projectId);
    emit({ location: { pathname: "/", state: { initialChatGptConversationId: target.threadId } } });
    emit({ historyAction: "REPLACE", location: { pathname: namedRoute, search: "" } });
    assert.equal(closed(), false);
    const other = namedRoute.replace(projectId, `g-p-${"b".repeat(32)}`);
    emit({ historyAction: "REPLACE", location: { pathname: other, search: "" } });
    assert.equal(closed(), true);
});

test("a cloud board draft retains the board only for its own native conversation", (context) => {
    const { emit, closed, bindCloudDraft } = workspaceFixture(context, "", "/");
    const project = "g-p-example";
    bindCloudDraft(target.threadId, project);
    const state = { initialChatGptConversationId: target.threadId, chatGptProjectId: project };
    emit({ location: { pathname: "/", search: "", state } });
    emit({
        historyAction: "REPLACE",
        location: { pathname: `/g/${project}/c/${target.threadId}`, search: "" },
    });
    assert.equal(closed(), false);
    emit({ historyAction: "PUSH", location: { pathname: `/c/${target.threadId}`, search: "" } });
    assert.equal(closed(), true);
});

test("the board follows a ChatGPT draft from its temporary route to its assigned conversation", (context) => {
    const draft = `local-chatgpt:${target.threadId}`;
    const project = "g-p-example";
    let serverId: string | undefined;
    const { emit, closed, bindCloudDraft } = workspaceFixture(context, "", "/", (id) =>
        id === draft ? serverId : undefined,
    );
    bindCloudDraft(draft, project);
    emit({ location: { pathname: "/", state: { initialChatGptConversationId: draft } } });
    emit({
        historyAction: "PUSH",
        location: { pathname: `/g/${project}/c/${encodeURIComponent(draft)}` },
    });
    assert.equal(closed(), false);
    serverId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    emit({ historyAction: "REPLACE", location: { pathname: `/c/${serverId}` } });
    assert.equal(closed(), false);
    emit({ historyAction: "PUSH", location: { pathname: `/g/${project}/c/${serverId}` } });
    assert.equal(closed(), true);
});

test("a cloud draft cannot keep the board open when an unrelated work is visited", (context) => {
    const { emit, closed, bindCloudDraft } = workspaceFixture(context, "", "/");
    bindCloudDraft(target.threadId);
    emit({
        location: {
            pathname: "/",
            search: "",
            state: { initialChatGptConversationId: target.threadId },
        },
    });
    emit({
        historyAction: "PUSH",
        location: { pathname: "/c/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", search: "" },
    });
    assert.equal(closed(), true);
});

test("an open board draft retains the board through submission and promotion to a thread", (context) => {
    const { emit, closed, setDraftOpen } = workspaceFixture(context, "", "/");
    setDraftOpen(true);
    emit({
        historyAction: "REPLACE",
        location: { pathname: `/local/${draftId}`, search: "", state: pending },
    });
    assert.equal(closed(), false);
    emit({
        historyAction: "REPLACE",
        location: { pathname, search: "?hostId=local", state: pending },
    });
    assert.equal(closed(), false);
    emit({ historyAction: "PUSH", location: { pathname: "/settings", search: "" } });
    assert.equal(closed(), true);
});

test("an open board draft can transition directly to its submitted thread", (context) => {
    const { emit, closed, setDraftOpen } = workspaceFixture(context, "", "/");
    setDraftOpen(true);
    emit({
        historyAction: "PUSH",
        location: { pathname, search: "", state: { submittedThreadId: target.threadId } },
    });
    assert.equal(closed(), false);
});

for (const { name, draftOpen, action, state } of [
    { name: "the draft popup is closed", draftOpen: false, action: "REPLACE", state: pending },
    { name: "history replays a prior submission", draftOpen: true, action: "POP", state: pending },
    { name: "the route has no submit marker", draftOpen: true, action: "REPLACE", state: null },
    {
        name: "the submit marker names another draft",
        draftOpen: true,
        action: "REPLACE",
        state: { ...pending, submittedThreadId: target.threadId },
    },
]) {
    test(`the board closes when ${name}`, (context) => {
        const { emit, closed, setDraftOpen } = workspaceFixture(context, "", "/");
        setDraftOpen(draftOpen);
        emit({
            historyAction: action,
            location: { pathname: `/local/${draftId}`, search: "", state },
        });
        assert.equal(closed(), true);
    });
}

test("a board can dispatch its route once, then a native destination retires that mount", async (context) => {
    const { id, emit, closed } = workspaceFixture(context);
    await navigateBesideBoard(id, "/", () => emit({ location: { pathname: "/", search: "" } }));
    assert.equal(closed(), false);
    const delayed = Promise.resolve().then(() => navigateBesideBoard(id, "/", assert.fail));
    emit({ location: { pathname: "/automations", search: "" } });
    await assert.rejects(delayed, { message: desktopAdapterIssue.leftBoard });
});

test("a delayed cloud navigation only dispatches from its own open card", async (context) => {
    const { id, setActiveOpen, closed } = workspaceFixture(context);
    const previous = "b0000000-0000-4000-8000-000000000002";
    const current = "b0000000-0000-4000-8000-000000000003";
    setActiveOpen(previous);
    const delayed = Promise.resolve().then(() =>
        navigateBesideBoard(id, "/c/work", assert.fail, previous),
    );
    setActiveOpen(current);
    await assert.rejects(delayed, (error: unknown) => {
        assert.ok(error instanceof Error);
        const message = diagnosticText(error);
        const locale = getLocale();
        context.after(() => setLocale(locale));
        for (const [next, label] of [
            ["en-US", "The request to open the session was canceled."],
            ["zh-CN", "会话打开请求已取消"],
        ] as const) {
            setLocale(next);
            assert.equal(error.message, desktopAdapterIssue.cancelled);
            assert.equal(readText(message), label);
        }
        return true;
    });
    assert.equal(await navigateBesideBoard(id, "/c/work", () => "opened", current), "opened");
    assert.equal(closed(), false);
});

test("the board survives Codex replacing the archived conversation with the home route", (context) => {
    const { id, emit, closed } = workspaceFixture(context, "?hostId=local");
    const release = preserveBoardOnArchive(id, target);
    assert.ok(release);
    emit({ historyAction: "REPLACE", location: { pathname: "/", search: "" } });
    assert.equal(closed(), false);
    release();
    emit({ historyAction: "PUSH", location: { pathname: "/automations", search: "" } });
    assert.equal(closed(), true);
});

for (const prefix of ["", "/g/g-p-archive-project"]) {
    test(`the board retains the archive fallback for a cloud ${prefix ? "project" : "default"} conversation`, (context) => {
        const { id, emit, closed } = workspaceFixture(
            context,
            "",
            `${prefix}/c/${target.threadId}`,
        );
        assert.equal(preserveBoardOnArchive(id, target), undefined);
        assert.equal(
            preserveBoardOnArchive(id, {
                cloud: true,
                threadId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            }),
            undefined,
        );
        const release = preserveBoardOnArchive(id, { cloud: true, threadId: target.threadId });
        assert.ok(release);
        emit({ historyAction: "REPLACE", location: { pathname: "/", search: "" } });
        assert.equal(closed(), false);
        release();
        emit({ historyAction: "PUSH", location: { pathname: "/automations", search: "" } });
        assert.equal(closed(), true);
    });
}

for (const scenario of [
    {
        name: "the same ID belongs to a different host",
        search: "?hostId=remote",
        action: "REPLACE",
    },
    { name: "the user navigates home", action: "PUSH" },
    { name: "the user goes back", action: "POP" },
    {
        name: "Codex replaces the page with another destination",
        action: "REPLACE",
        path: "/settings",
    },
    { name: "the archive request has ended", action: "REPLACE", settled: true },
]) {
    test(`archive does not retain the board when ${scenario.name}`, (context) => {
        const { id, emit, closed } = workspaceFixture(context, scenario.search);
        const release = preserveBoardOnArchive(id, target);
        if (scenario.settled) release?.();
        emit({
            historyAction: scenario.action,
            location: { pathname: scenario.path ?? "/", search: "" },
        });
        assert.equal(closed(), true);
    });
}

test("a narrow board retains its navigation handle across an independent native route", async (context) => {
    const { id, emit, closed } = workspaceFixture(context, "", pathname, undefined, false);
    emit({ location: { pathname: "/settings", search: "" } });
    assert.equal(closed(), false);
    await navigateBesideBoard(id, pathname, () => emit({ location: { pathname, search: "" } }));
    assert.equal(closed(), false);
});

for (const [label, current, search, accepted] of [
    ["same local worktree draft", draftId, "", true],
    ["different draft", `client-new-thread:${crypto.randomUUID()}`, "", false],
    ["other host", draftId, "?hostId=remote-ssh:x", false],
    ["ambiguous host", draftId, "?hostId=local&hostId=other", false],
] as const) {
    test(`a submission without pendingChatStart checks the board's own draft: ${label}`, (context) => {
        const { emit, closed, bindLocalDraft } = workspaceFixture(context, "", "/");
        bindLocalDraft(draftId);
        emit({
            historyAction: "REPLACE",
            location: {
                pathname: `/local/${current}`,
                search,
                state: { submittedThreadId: current },
            },
        });
        assert.equal(closed(), !accepted);
    });
}
