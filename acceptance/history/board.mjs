import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const load = createRequire(resolve(process.env.HISTORY_BUILD ?? ".", "dist/index.js"));
export const { observeBoardChanges } = load("./runtime/board/observation.js");
export const { createIndexGate } = load("./extensions/history-index.js");
const { createBoardService } = load("./extensions/service.js");
const { createDesktopConnection } = load("./extensions/desktop/connection.js");
const { fixtureHost } = load("./extensions/fixture-host.js");
const { defaults } = load("./extensions/settings.js");
const { emptyLedger } = load("./extensions/ledger.js");
const { settleArchiveOperation } = load("./extensions/archive.js");

export const remote = "remote-ssh-discovered:history";
export const page = (data) => ({ data, nextCursor: null });

export function unclassified(view, threadId, host = "local") {
    const matches = (card) => card.hostId === host && card.threadId === threadId;
    const cards = view.sessions.filter(matches);
    assert.equal(cards.length, 1, threadId);
    assert.equal(view.recoveringSessions.some(matches), false);
    const [card] = cards;
    assert.equal(card.state, null);
    assert.equal(card.automaticState, undefined);
    assert.equal(card.canDefer, false);
    assert.equal(card.canOpen, true);
    assert.equal(card.canArchive, true);
    return card;
}

export function historicalThread(index) {
    const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    return {
        id,
        name: `History ${index}`,
        preview: "Input",
        cwd: "/fixture",
        path: `/fixture/${id}.jsonl`,
        projectId: null,
        updatedAt: 2,
        createdAt: 1,
        recencyAt: 2,
        section: null,
        sectionEnteredAt: null,
        ephemeral: false,
        source: "exec",
        sessionId: id,
        historyMode: "paginated",
        status: { type: "notLoaded" },
        turns: [],
    };
}

async function sidebar({ kind, hostId }, account, count) {
    count(`sidebar/${kind}`, hostId);
    switch (kind) {
        case "context":
            return account;
        case "side-chat-links":
            return { kind: "available", links: [] };
        case "data-home":
            return `/fixture/${hostId}`;
        case "project-registry":
            return { entries: [], canCreate: false, canEdit: false, canRemove: false };
        default:
            assert.fail(kind);
    }
}

export function boardLab({
    rpc,
    hosts = ["local"],
    archive,
    nativeArchive,
    indexGate = createIndexGate(),
    journal = fixtureHost(),
    settings = {},
    signal,
}) {
    globalThis.window ??= globalThis;
    let ledger = emptyLedger();
    const calls = [];
    const indexResults = [];
    const count = (method, host, id) => calls.push({ method, host, id });
    const account = { accountId: "fixture", userId: "user", sections: [] };
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: hosts }),
        sidebar: (request) => sidebar(request, account, count),
        async send({ hostId, request: { id, method, params } }) {
            count(method, hostId, params.threadId);
            const reply = (data) =>
                desktop.receive({ type: "mcp-response", hostId, message: { id, ...data } });
            try {
                const result =
                    method === "project/list"
                        ? page([])
                        : method.startsWith("thread/")
                          ? await rpc(method, params, hostId)
                          : await journal.files(method, params);
                reply({ result });
            } catch (error) {
                reply({ error: { code: error.code, message: error.message } });
            }
        },
        async nativeArchive(operation) {
            count(`native/${operation.action}`, operation.hostId, operation.threadId);
            if (nativeArchive) return nativeArchive(operation);
            if (operation.action === "prepare")
                return {
                    status: "approved",
                    impact: { running: operation.active, turn: null, task: null },
                };
            assert.ok(archive);
            await archive(operation);
            return { status: "done" };
        },
    });
    const ports = {
        indexGate(owner, request) {
            if (request.result !== undefined) indexResults.push(request.result);
            return indexGate(owner, request);
        },
        signal,
        load: async () => ({ records: {}, legacyCachedCards: [] }),
        loadLedger: async () => ledger,
        loadTaskCache: async () => [],
        saveTaskCache: async () => {},
        writeLedger: async (_account, { next }) => {
            ledger = next;
            return { committed: true, ledger };
        },
        settleLedger: async (_account, settlement) => {
            ledger = settleArchiveOperation(ledger, settlement);
        },
        settings: async () => ({ ...defaults, ...settings }),
        authority() {},
        proof() {},
        closePage() {},
    };
    for (const [key, fn] of Object.entries(ports)) {
        if (typeof fn !== "function" || key === "proof" || key === "closePage") continue;
        ports[key] = (...args) => {
            count(`controller/${key}`);
            return fn(...args);
        };
    }
    const service = createBoardService(desktop, ports);
    return { service, desktop, account, calls, journal, indexResults };
}

export function totals(calls) {
    const methods = calls.map(({ method }) => method);
    const count = (name) => methods.filter((m) => m === `thread/${name}`).length;
    const ledger = methods.filter((m) => m.startsWith("fs/") || m === "command/exec").length;
    const directory = count("list"),
        turns = count("turns/list"),
        detail = count("read"),
        timeline = count("timeline/list"),
        repair = count("realtime/list");
    const controller = methods.filter((m) => m.startsWith("controller/")).length;
    const other =
        calls.length - directory - turns - detail - timeline - repair - ledger - controller;
    return {
        directory,
        turns,
        detail,
        timeline,
        repair,
        ledger,
        other,
        controller,
        total: calls.length,
    };
}
