import assert from "node:assert/strict";
import { test } from "node:test";
import { getLocale, readText, setLocale } from "../dist/i18n/core.js";
import { cloudIssue } from "../dist/i18n/wire/cloud.js";
import { createArchiveActions } from "../dist/ui/archive/controls.js";
import { bindDesktopResults } from "../dist/ui/archive/pilot.js";
import { createWindowResults, resultTarget } from "../dist/ui/archive/recent-results.js";
import { createBoardBrowse } from "../dist/ui/browse/scope.js";
import { sessionHost, sessionTitle } from "../dist/ui/session.js";
import { createSessionChanges } from "../dist/ui/session-changes.js";

function fixture() {
    const card = {
        id: "target",
        accountScope: "scope",
        accessId: "visit",
        hostId: "remote-ssh:main",
        remote: true,
        title: "Meeting",
        note: "",
        updatedAt: 1,
        state: "review",
        canArchive: true,
        readOnly: false,
        version: 1,
        inputVersion: 1,
        sectionVersion: "v1",
        archiveTurnId: "turn",
        archiveInputKey: "input",
    };
    const data = {
        accountScope: "scope",
        sessions: [card],
        health: {},
        projectCatalog: { loaded: true, items: [] },
        states: { review: "待审阅" },
    };
    const changes = createSessionChanges();
    const writes = [];
    const messages = [];
    const result = Promise.withResolvers();
    const batches = [];
    const request = async (path, body) => {
        if (path === "/api/archive-batches") return { batches };
        assert.equal(path, "/api/archive");
        assert(body);
        writes.push(body);
        return result.promise;
    };
    const bind = (desktopResults) =>
        createArchiveActions({
            desktopResults,
            changes,
            windowRequest: request,
            request,
            snapshot: () => data,
            announce: (text) => messages.push(readText(text)),
            busy: () => false,
            dragActive: () => false,
            editorOpen: () => false,
            load: async () => {},
            invalidateSnapshot() {},
            render() {},
        });
    return { card, data, changes, writes, messages, result, bind, batches, request };
}

test("one window locks a session across mounts while only the board projects an optimistic archive", async () => {
    const { card, data, changes, writes, result, bind } = fixture();
    const pending = bind().submitCard(card);
    const other = bind();
    assert.equal(other.cardActions(card).canSubmit, false);
    assert.equal(other.cardActions(card).progressCode, "archiving");
    await other.submitCard(card);
    assert.equal(writes.length, 1);
    assert.deepEqual(changes.project(data).sessions, []);
    assert.deepEqual(changes.project(data, "sidebar").sessions, [card]);
    assert.equal(changes.busy("scope", { ...card, accessId: "other" }), false);
    assert.equal(changes.busy("scope", { ...card, hostId: "local" }), false);
    result.resolve({ item: { id: card.id, status: "rejected", message: "refused" } });
    await pending;
    assert.equal(other.cardActions(card).canSubmit, true);
    assert.deepEqual(changes.project(data).sessions, [card]);
});

test("archive eligibility and write counts stay fixed while labels follow the selected language", async (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const { bind, card, result, writes } = fixture();
    const actions = bind();
    const submitted = actions.submitCard(card);
    const busy = actions.cardActions(card);
    const work = actions.cardActions({
        ...card,
        id: "work",
        cloudSource: "work",
        archivePending: true,
        archiveMessage: cloudIssue.archiveUndone,
    });
    for (const locale of ["en-US", "zh-CN", "en-US"]) {
        setLocale(locale);
        assert.equal(busy.progressCode, "archiving");
        assert.equal(work.progressCode, "pending");
        assert.equal(work.archiveDiagnostic, cloudIssue.archiveUndone);
        assert.equal(busy.progress, locale === "en-US" ? "Archiving" : "归档中");
        assert.equal(work.progress, locale === "en-US" ? "Pending check" : "待核对");
        assert.equal(
            work.archiveMessage,
            locale === "en-US" ? "The client undid the archive action." : "客户端已撤销归档",
        );
        assert.equal(actions.cardActions(card).canSubmit, false);
        assert.equal(work.canSubmit, false);
        assert.equal(writes.length, 1);
    }
    result.resolve({ item: { id: card.id, status: "rejected" } });
    await submitted;
    assert.equal(actions.cardActions(card).canSubmit, true);
});

test("an archive gesture cannot follow changed input, placement, access or terminal evidence", async () => {
    const { card, data, bind, writes } = fixture();
    const turn = { turnId: "cloud", messageId: "reply", state: "review", endedAt: 2 };
    const actions = bind();
    for (const delta of [
        { version: 2 },
        { inputVersion: 2 },
        { sectionVersion: "v2" },
        { archiveInputKey: "other" },
        { archiveTurnId: "new" },
        { accessId: "new" },
        { accountScope: "other" },
        { updatedAt: 3 },
        { canArchive: false },
        { archiveRestorePending: true },
        { archivePending: true },
    ]) {
        data.sessions = [{ ...card, ...delta }];
        await actions.submitCard(card);
    }
    const work = { ...card, cloudSource: "work", cloudArchiveTurn: turn };
    for (const change of [
        { turnId: "new" },
        { messageId: "other" },
        { state: "blocked" },
        { endedAt: 3 },
    ]) {
        data.sessions = [{ ...work, cloudArchiveTurn: { ...turn, ...change } }];
        await actions.submitCard(work);
    }
    assert.deepEqual(writes, []);
});

test("lost native receipts are reconciled by attempt after remount without a second write", async () => {
    const { card, changes, writes, result, bind, batches } = fixture();
    const pending = bind().submitCard(card);
    result.reject(new Error("lost"));
    await pending;
    assert.equal(changes.busy("scope", card), true);
    const next = bind();
    assert.equal(next.cardActions(card).progress, undefined);
    assert.equal(next.cardActions(card).canSubmit, false);
    assert(writes[0]);
    batches.push({
        id: writes[0].attemptId,
        items: [{ id: card.id, status: "newInput" }],
    });
    next.update();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(next.cardActions(card).canSubmit, true);
    assert.equal(writes.length, 1);
});

test("a late archive rejection cannot release a successor or announce across accounts", async () => {
    const { card, data, changes, result, bind, messages } = fixture();
    const actions = bind();
    const pending = actions.submitCard(card);
    data.sessions = [{ ...card, accessId: "new" }];
    actions.update();
    assert(data.sessions[0]);
    const next = changes.patch("scope", data.sessions[0], { note: "newer" });
    result.resolve({ item: { id: card.id, status: "rejected" } });
    await pending;
    assert.equal(changes.busy("scope", data.sessions[0]), true);
    assert.deepEqual(messages, []);
    next();
});

test("a definite pre-dispatch refusal immediately unlocks the row without treating it as a lost reply", async () => {
    const { ArchivePreconditionError } = await import("../dist/extensions/archive.js");
    const { bind, result, card, changes, messages } = fixture();
    const submit = bind().submitCard(card);
    result.reject(new ArchivePreconditionError("access changed"));
    await submit;
    assert.equal(changes.busy("scope", card), false);
    assert.deepEqual(messages, ["access changed"]);
});

test("a receipt for another session cannot settle the active attempt", async () => {
    const { bind, card, result, batches, writes } = fixture();
    const actions = bind();
    const submitted = actions.submitCard(card);
    const wrong = { id: "different", status: "rejected" };
    batches.push({ id: writes[0].attemptId, items: [wrong] });
    result.resolve({ item: wrong });
    await submitted;
    assert.equal(actions.cardActions(card).canSubmit, false);
    batches[0].items = [{ ...wrong, id: card.id }];
    actions.update();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(actions.cardActions(card).canSubmit, true);
});

for (const local of [false, true]) {
    test(`a pending ${local ? "local" : "SSH"} archive restores the card and unlocks after rejection`, async () => {
        const { card, data, changes, writes, result, bind, batches, request, messages } = fixture();
        const results = createWindowResults();
        const desktop = bindDesktopResults(results, { owns: () => true, request });
        const account = results.select(card.accountScope);
        if (local) Object.assign(card, { hostId: "local", remote: false });
        data.recentResults = true;
        const actions = bind(desktop);
        const pending = actions.submitCard(card);
        result.resolve({ item: { id: card.id, status: "pending" } });
        await pending;
        assert.deepEqual(changes.project(data).sessions, [card]);
        assert.equal(actions.cardActions(card).progress, undefined);
        assert.equal(actions.cardActions(card).canSubmit, false);
        assert.deepEqual(messages, []);
        batches.push({
            id: writes[0].attemptId,
            items: [{ id: card.id, status: "rejected", message: "原生拒绝" }],
        });
        await desktop.reconcile();
        actions.update();
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(actions.cardActions(card).canSubmit, true);
        assert.equal(account.archives.size, 0);
        assert.equal(writes.length, 1);
        assert.deepEqual(messages, ["原生拒绝"]);
    });
}

test("an offline Codex archive does not replace the title with a persistent status", () => {
    const { card, bind } = fixture();
    const actions = bind().cardActions({ ...card, archivePending: true, archiveMessage: "待核对" });
    assert.equal(actions.progress, undefined);
    assert.equal(actions.archiveMessage, undefined);
    assert.equal(actions.canSubmit, false);
});

test("SSH rejection appears once in the active result bubble without inline feedback", async () => {
    const { card, data, result, bind, request, messages, writes } = fixture();
    const results = createWindowResults();
    const desktop = bindDesktopResults(results, { owns: () => true, request });
    const account = results.select(card.accountScope);
    desktop.mount(() => true);
    data.recentResults = true;
    const actions = bind(desktop);
    const pending = actions.submitCard(card);
    result.resolve({ item: { id: card.id, status: "rejected", message: "请稍后再点一次归档" } });
    await pending;
    assert.equal(account.bubble.value, writes[0].attemptId);
    assert.equal(account.entries.value.length, 1);
    assert.equal(account.entries.value[0].target.hostId, card.hostId);
    assert.equal(account.entries.value[0].message, "请稍后再点一次归档");
    assert.deepEqual(messages, []);
    actions.update();
    assert.equal(actions.cardActions(card).canSubmit, true);
    data.sessions = [{ ...card, accessId: "replaced" }];
    actions.update();
    assert.equal(account.bubble.value, undefined);
    assert.deepEqual(account.entries.value, []);
});

test("restore certainty follows receipts and survives locale changes and similar external text", async (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const { card } = fixture();
    const results = createWindowResults();
    const account = results.select(card.accountScope);
    const detail = "未能确认恢复结果。E_503";
    let calls = 0;
    const desktop = bindDesktopResults(results, {
        owns: () => true,
        async request(path, body) {
            assert.equal(path, "/api/archive-restore");
            assert.deepEqual(body, { id: card.id });
            calls++;
            if (calls === 1) throw Error(detail);
            return { restored: false, message: detail };
        },
    });
    setLocale("en-US");
    const lost = await desktop.restore(account, card, () => true);
    assert.equal(lost.unconfirmed, true);
    assert.equal(account.entries.value.length, 0);
    assert.equal(readText(lost.result), `Couldn’t confirm the restore result. ${detail}`);
    setLocale("zh-CN");
    assert.equal(readText(lost.result), `未能确认恢复结果。${detail}`);
    assert.equal(calls, 1);
    const denied = await desktop.restore(account, card, () => true);
    assert.equal(denied.unconfirmed, undefined);
    assert.equal(account.entries.value[0].kind, "restore-rejected");
    assert.equal(readText(denied.result), `恢复未完成。${detail}`);
    setLocale("en-US");
    assert.equal(readText(denied.result), `Restore incomplete. ${detail}`);
    assert.equal(calls, 2);
    assert.equal(account.restoring.size, 0);
    assert.equal(account.entries.value[0].message, detail);
});

test("archive results keep title provenance and unread state across locale changes", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    setLocale("zh-CN");
    const { card } = fixture();
    const account = createWindowResults().select(card.accountScope);
    const literal = { ...card, title: "未命名会话", cloudSource: "unknown" };
    const target = resultTarget({ ...literal, titleMissing: true });
    account.record("receipt", target, { kind: "archived" }, true);
    const entries = account.entries.value;
    for (const locale of ["en-US", "zh-CN", "en-US"]) {
        setLocale(locale);
        assert.equal(account.entries.value, entries);
        assert.equal(entries[0].unread, true);
        assert.equal(account.bubble.value, "receipt");
        assert.equal(sessionTitle(resultTarget(literal)), literal.title);
        assert.equal(sessionTitle(target), locale === "en-US" ? "Untitled session" : "未命名会话");
        assert.equal(sessionHost(target), locale === "en-US" ? "Source unconfirmed" : "来源待确认");
        assert.equal(target.hostLabel, undefined);
    }
});

test("archive project labels retain every origin alias without formatting unrelated project paths", (t) => {
    const initial = getLocale();
    t.after(() => setLocale(initial));
    const { card, data } = fixture();
    const project = {
        id: "a",
        remote: true,
        hostLabel: "Example",
        hostId: card.hostId,
        origin: "targetServer",
        label: "Lab · Example",
        paths: ["/a"],
    };
    const other = {
        ...project,
        id: "unrelated",
        label: "Other",
        get paths() {
            throw new Error("unexpected path lookup");
        },
    };
    data.projectCatalog.items.push(project, { ...project, id: "b" }, other);
    const browse = createBoardBrowse({}, { snapshot: () => data });
    const en = "Lab · Host project · /a · a";
    const zh = "Lab · 主机项目 · /a · a";
    for (const [lang, expected] of [
        ["en-US", en],
        ["zh-CN", zh],
    ]) {
        setLocale(lang);
        const presentation = browse.projectPresentation({ ...card, projectId: project.id });
        assert.equal(presentation.label, expected);
        assert.ok(presentation.searchLabels.includes(en));
        assert.ok(presentation.searchLabels.includes(zh));
    }
});

test("board and history search distinguish built-in labels from identically named sessions", (t) => {
    const before = getLocale();
    t.after(() => setLocale(before));
    const { card, data } = fixture();
    const literal = { ...card, hostId: "local", hostLabel: "本机", title: "未命名会话" };
    const unnamed = { ...literal, id: "placeholder", titleMissing: true };
    const english = { ...literal, id: "english", title: "Untitled session" };
    const work = {
        ...literal,
        id: "work",
        cloudSource: "work",
        hostLabel: "ChatGPT Work",
        title: "新会话",
        titleMissing: true,
        cloudProject: "未命名项目",
        cloudProjectMissing: true,
    };
    data.sessions = [literal, unnamed, english, work];
    data.recoveringSessions = [{ ...unnamed, id: "summary" }];
    const { filters } = createBoardBrowse({}, { snapshot: () => data, locked: () => false });
    for (const [query, expected, summary = false] of [
        ["Untitled session", ["placeholder", "english"], true],
        ["未命名会话", [literal.id, "placeholder"], true],
        ["new session", ["work"]],
        ["Untitled project", ["work"]],
        ["This device", [literal.id, "placeholder", "english"], true],
    ]) {
        Object.assign(filters.state, { search: true, query });
        for (const lang of ["en-US", "zh-CN", "en-US"]) {
            setLocale(lang);
            filters.update(data);
            assert.deepEqual(
                filters.view.matching.map(({ id }) => id),
                expected,
            );
            assert.deepEqual(
                filters.view.summaries.map(({ id }) => id),
                summary ? ["summary"] : [],
            );
            assert.equal(filters.state.query, query);
        }
    }
});

test("an unnamed project and a user project stay distinguishable in every locale", (t) => {
    const before = getLocale();
    t.after(() => setLocale(before));
    const { data } = fixture();
    data.cloudEnabled = true;
    const projects = [
        { id: "cn-id", title: "未命名项目" },
        { id: "en-id", title: "Untitled project" },
    ];
    data.cloudProjects = projects;
    const { filters } = createBoardBrowse({}, { snapshot: () => data, locked: () => false });
    const cloud = () => filters.view.projects.filter((option) => option.group?.id === "cloud");
    filters.update(data);
    assert.deepEqual(
        cloud().map(({ description }) => description),
        ["", ""],
    );
    data.cloudProjects = [
        ...projects,
        { id: "missing-id", title: "未命名项目", titleMissing: true },
    ];
    filters.update(data);
    const choices = cloud();
    for (const [lang, caption] of [
        ["en-US", "Untitled project"],
        ["zh-CN", "未命名项目"],
        ["en-US", "Untitled project"],
    ]) {
        setLocale(lang);
        assert.deepEqual(
            choices.map(({ description }) => description),
            data.cloudProjects.map(({ id }) => id),
        );
        assert.deepEqual(
            choices.map(({ name }) => name),
            ["未命名项目", "Untitled project", caption],
        );
        for (const [index, { id }] of data.cloudProjects.entries()) {
            assert.equal(choices[index].keywords.includes(id), true);
        }
    }
});
