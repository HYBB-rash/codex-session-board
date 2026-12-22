import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { connect, mark, model, seedIdentity, targets, until } from "./native-composer-cdp.mjs";
import { withPeerAppServer } from "./native-peer.mjs";

const require = createRequire(import.meta.url);
const { connectBoard } = require("./dist/compat/client.js");
const { linuxAppPids } = require("./dist/installer/system-files.js");
const execute = promisify(execFile);
const copy = resolve("state/test-app");
const findActive = (snapshot, id) =>
    snapshot.sessions.find((row) => row.id === id && !row.archived);
const noteFor = (scenario) => `Restart proof ${scenario}`;

function revisions({ version, sectionVersion, inputVersion }) {
    return { version, sectionVersion, inputVersion };
}

async function connectDesktop() {
    const target = await until(async () => (await targets())[0], "real Desktop window");
    const client = connect(target);
    await seedIdentity(client);
    await until(
        () =>
            client.evaluate(
                `Boolean(document.querySelector('[data-codex-enhancer-product-mode]'))`,
            ),
        "Enhancer board launcher",
    );
    return { client, target, request: (await connectBoard("state/session-board")).request };
}

async function prepareSessions(desktop) {
    const { request } = desktop;
    const sessions = await withPeerAppServer(async ({ request: peer, completeTurn }) => {
        const created = {};
        for (const scenario of ["new-turn", "archive", "unchanged"]) {
            const { thread } = await peer("thread/start", { cwd: process.cwd() });
            const turn = await completeTurn(thread.id, noteFor(scenario));
            created[scenario] = { id: thread.id, turn };
        }
        return created;
    });
    for (const [scenario, entry] of Object.entries(sessions)) {
        const { id } = entry;
        const card = await until(async () => {
            const current = findActive(await request("/api/refresh", {}), id);
            return current?.state === "review" && current.lifecycleManaged && current.canDefer
                ? current
                : null;
        }, `initial ${scenario} card`);
        const intent = scenario === "archive" ? "save-note" : "defer";
        const { session } = await request("/api/state", {
            ...revisions(card),
            id,
            intent,
            note: noteFor(scenario),
        });
        assert.equal(session.state, intent === "defer" ? "deferred" : "review");
        assert.equal(session.note, noteFor(scenario));
        entry.accountScope = session.accountScope;
        entry.saved = revisions(session);
    }
    return sessions;
}

async function appServers() {
    const processes = await Promise.all(
        linuxAppPids(copy, "copy").map(async (pid) => ({
            pid,
            args: await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => ""),
        })),
    );
    return processes
        .filter(({ args }) => args.split("\0").includes("app-server"))
        .map(({ pid }) => pid);
}

async function runWhileStopped(desktop, sessions) {
    const oldProcesses = linuxAppPids(copy, "copy");
    const oldServers = await appServers();
    assert.ok(oldServers.length > 0, "the Desktop App Server must have started");
    desktop.client.close();
    await import("./native-navigation-stop.mjs");
    assert.deepEqual(linuxAppPids(copy, "copy"), []);
    await assert.rejects(desktop.request("/api/sessions"));
    mark("cold-restart-old-processes-stopped", { desktop: oldProcesses, appServers: oldServers });

    const changed = sessions["new-turn"];
    const archived = sessions.archive;
    await withPeerAppServer(async ({ request, completeTurn, pid }) => {
        assert.ok(pid && !oldServers.includes(String(pid)));
        const { thread } = await request("thread/resume", { threadId: changed.id });
        assert.equal(thread.id, changed.id);
        const turn = await completeTurn(changed.id, "Completed while Desktop was stopped");
        assert.notEqual(turn, changed.turn);
        changed.nextTurn = turn;
        await request("thread/archive", { threadId: archived.id });
        const { data } = await request("thread/list", {
            includedThreadIds: [archived.id],
            archived: true,
            limit: 1,
        });
        assert.deepEqual(
            data.map(({ id }) => id),
            [archived.id],
        );
        await wait(1200);
        const newer = [];
        for (let index = 0; index < 3; index++) {
            const { thread: other } = await request("thread/start", { cwd: process.cwd() });
            await completeTurn(other.id, `Newer history ${index}`);
            newer.push(other.id);
        }
        const active = (await request("thread/list", { archived: false })).data.map(({ id }) => id);
        assert.ok(active.includes(changed.id));
        assert.ok(
            newer.every(
                (id) => active.includes(id) && active.indexOf(id) < active.indexOf(changed.id),
            ),
        );
        mark("cold-restart-peer-changes", {
            pid,
            changed: changed.id,
            turn,
            archived: archived.id,
            newer,
        });
    });
    assert.deepEqual(linuxAppPids(copy, "copy"), []);
    await assert.rejects(desktop.request("/api/sessions"));
}

async function waitForAutomaticReadback({ id, accountScope, saved, nextTurn }) {
    assert.match(accountScope, /^[a-f0-9]{64}$/);
    const stores = (await readdir("state/codex-home")).filter((name) =>
        name.startsWith("enhancer-tasks-v2-"),
    );
    assert.deepEqual(stores, [`enhancer-tasks-v2-${accountScope}`]);
    const version = saved.version + 1;
    const file = `state/codex-home/${stores[0]}/${id}.${version}.json`;
    const revision = await until(
        async () => JSON.parse(await readFile(file, "utf8")),
        "automatic host revision before any board request",
        45000,
    );
    assert.equal(revision.schemaVersion, 2);
    assert.equal(revision.record, undefined);
    const record = revision.session;
    assert.equal(record.version, version);
    assert.equal(record.decision, undefined);
    assert.equal(record.execution.observedOn?.thread, id);
    assert.equal(record.execution.observedOn?.scope, accountScope);
    assert.equal(record.execution.turnId, nextTurn);
    assert.equal(record.execution.state, "review");
    assert.equal(record.execution.termination, "completed");
    assert.equal(record.note, noteFor("new-turn"));
    mark("cold-restart-automatic-readback", { id, version, nextTurn });
}

async function confirmAfterRestart(desktop, sessions) {
    const { request } = desktop;
    const changed = sessions["new-turn"];
    const archived = sessions.archive;
    const unchanged = sessions.unchanged;
    if (process.env.VERIFY_AUTOMATIC_READBACK === "1") await waitForAutomaticReadback(changed);
    const initial = await until(async () => {
        await seedIdentity(desktop.client);
        const snapshot = await request("/api/sessions");
        return snapshot.health.scanComplete && snapshot;
    }, "first snapshot from the restarted board");
    const initialChanged = findActive(initial, changed.id);
    const initialArchived = findActive(initial, archived.id);
    mark("cold-restart-first-snapshot", {
        newTurn: initialChanged && {
            state: initialChanged.state,
            readOnly: initialChanged.readOnly,
        },
        archiveIsActive: Boolean(initialArchived),
    });
    assert.ok(initialChanged?.canOpen, "the offline turn vanished while loading history");
    assert.equal(initialChanged.accountScope, changed.accountScope);
    assert.ok(!initial.recoveringSessions.some(({ id }) => id === changed.id));
    assert.ok(
        initialChanged.state === "review" ||
            (initialChanged.state === null && !initialChanged.canDefer),
        "the first snapshot projected an unsupported state after an offline turn",
    );
    assert.equal(initialArchived, undefined, "an external archive reappeared in the active list");

    const review = await until(async () => {
        const row = findActive(await request("/api/refresh", {}), changed.id);
        return row?.state === "review" && row.version > changed.saved.version ? row : null;
    }, "the offline turn takes over from the old deferral");
    assert.equal(review.note, noteFor("new-turn"));
    assert.equal(review.version, changed.saved.version + 1);
    assert.equal(review.archiveTurnId, changed.nextTurn);
    assert.equal(review.automaticState, "review");
    assert.equal(review.manual, false);
    const keep = await until(async () => {
        const current = findActive(await request("/api/refresh", {}), unchanged.id);
        return current?.state === "deferred" && current;
    }, "the unchanged deferral remains after its own readback");
    const snapshot = await request("/api/sessions");
    assert.equal(keep.note, noteFor("unchanged"));
    assert.equal(keep.version, unchanged.saved.version);
    assert.equal(keep.inputVersion, unchanged.saved.inputVersion);
    const history = snapshot.archivedSessions.find(({ id }) => id === archived.id);
    assert.equal(history?.note, noteFor("archive"));
    assert.equal(history.archivedAt, undefined);
    await assert.rejects(request("/api/open", { id: archived.id }), /已归档/);
    const transcript = await request("/api/archive-read", { id: archived.id });
    assert.ok(
        transcript.turns.some(({ messages }) =>
            messages.some(
                ({ role, text }) => role === "userMessage" && text === noteFor("archive"),
            ),
        ),
    );
    assert.deepEqual(await request("/api/archive-restore", { id: archived.id }), {
        restored: true,
    });
    assert.equal(
        findActive(await request("/api/refresh", {}), archived.id)?.note,
        noteFor("archive"),
    );
    const { sessions: final } = await request("/api/refresh", {});
    assert.deepEqual(revisions(final.find(({ id }) => id === changed.id)), revisions(review));
    assert.deepEqual(revisions(final.find(({ id }) => id === unchanged.id)), revisions(keep));
    mark("cold-restart-recovered", {
        review: review.version,
        unchanged: keep.version,
        archived: archived.id,
    });
}

assert.equal(process.cwd(), "/tmp/test-home/runtime");
let desktop;
try {
    desktop = await connectDesktop();
    const originalTarget = desktop.target.id;
    const sessions = await prepareSessions(desktop);
    await runWhileStopped(desktop, sessions);
    const settingsFile = "state/session-board/config.json";
    const settings = JSON.parse(await readFile(settingsFile, "utf8"));
    await writeFile(settingsFile, JSON.stringify({ ...settings, historyPerPoll: 1 }));
    await wait(4000);
    await execute(process.execPath, [
        "dist/bin/codex-enhancer.js",
        "launch",
        "--ozone-platform=x11",
        `--remote-debugging-port=${process.env.APP_CDP_PORT}`,
        "--remote-debugging-address=127.0.0.1",
    ]);
    desktop = await connectDesktop();
    assert.notEqual(desktop.target.id, originalTarget);
    const servers = await appServers();
    assert.ok(servers.length > 0);
    mark("cold-restart-new-app-server", servers);
    await confirmAfterRestart(desktop, sessions);
} finally {
    desktop?.client.close();
    model.close();
    model.closeAllConnections();
}
