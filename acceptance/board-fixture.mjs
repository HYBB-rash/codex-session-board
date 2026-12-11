import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
    existsSync,
    linkSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createDesktopConnection } from "../dist/extensions/desktop/connection.js";
import { createBoardRecords } from "../dist/extensions/records.js";
import { createBoardService } from "../dist/extensions/service.js";
import { defaults } from "../dist/extensions/settings.js";
import { boardStorageChannels } from "../dist/runtime/board/authority/storage.js";

const threadId = "00000000-0000-4000-8000-000000000001";
const host = "local";
const section = (state) => `section-${state}`;
const replica = (state) => `local-section-${state}`;

function session(state, clock) {
    return {
        id: threadId,
        name: "验收会话",
        preview: "",
        cwd: "/fixture",
        projectId: null,
        updatedAt: clock,
        createdAt: clock,
        recencyAt: clock,
        section: { id: replica(state), name: state },
        sectionEnteredAt: clock,
        ephemeral: false,
        status: { type: "active" },
        turns: [],
    };
}

const firstTurn = () => ({
    id: "round-one",
    status: "inProgress",
    itemsView: "summary",
    startedAt: 1001,
    items: [{ id: "input-one", type: "userMessage" }],
});

function observation(phase, clock) {
    const turn = firstTurn();
    const statuses = {
        running: { type: "active" },
        approval: { type: "active", activeFlags: ["waitingOnApproval"] },
        input: { type: "active", activeFlags: ["waitingOnUserInput"] },
        error: { type: "systemError" },
        finished: { type: "idle" },
    };
    assert.ok(Object.hasOwn(statuses, phase), `未知阶段 ${phase}`);
    if (phase === "finished") {
        turn.status = "completed";
        turn.completedAt = clock;
    }
    return { status: statuses[phase], turn };
}

function taskFiles(method, { path, command, cwd, dataBase64 }, directory) {
    const ownedPath = (value) => {
        assert.ok(value?.startsWith(`${directory}/`));
        return value;
    };
    switch (method) {
        case "command/exec":
            if (command[3] === "enhancer-ledger-publication") {
                try {
                    execFileSync("/bin/sh", command.slice(1), { cwd: ownedPath(cwd) });
                    return { exitCode: 0 };
                } catch (error) {
                    if (!Number.isSafeInteger(error.status)) throw error;
                    return { exitCode: error.status };
                }
            }
            if (command[0] === "/bin/sh") mkdirSync(ownedPath(command[4]), { recursive: true });
            else {
                assert.equal(command[0], "/bin/ln");
                linkSync(ownedPath(command[1]), ownedPath(command[2]));
            }
            return { exitCode: 0 };
        case "fs/readDirectory":
            return {
                entries: readdirSync(ownedPath(path)).map((fileName) => ({
                    fileName,
                    isFile: true,
                })),
            };
        case "fs/readFile":
            return { dataBase64: readFileSync(ownedPath(path), "base64") };
        case "fs/writeFile":
            writeFileSync(ownedPath(path), dataBase64, "base64");
            return {};
        case "fs/remove":
            unlinkSync(ownedPath(path));
            return {};
        case "fs/watch":
        case "fs/unwatch":
            return {};
        default:
            assert.fail(`模型路径意外发送 ${method}`);
    }
}

function taskJournal(directory) {
    const folders = readdirSync(directory).filter((entry) =>
        entry.startsWith("enhancer-tasks-v1-"),
    );
    return folders.flatMap((folder) => {
        const journal = join(directory, folder);
        return readdirSync(journal)
            .sort()
            .map((file) => readFileSync(join(journal, file), "utf8"));
    });
}

export function createBoardFixture(directory, states, hooks = {}) {
    const identity = { accountId: "acceptance-account", userId: hooks.userId ?? "acceptance-user" };
    const account = JSON.stringify([identity.accountId, identity.userId]);
    const hostTasks = hooks.settings?.taskState === "host";
    const sections = (hostTasks ? [] : states).map(([state, label]) => ({
        id: section(state),
        name: label,
        hostSectionIds:
            hooks.lazyDeferred && state === "deferred" ? {} : { [host]: replica(state) },
        itemKeys: [],
    }));
    const thread = session("review", 1000);
    if (hostTasks) {
        thread.section = null;
        thread.sectionEnteredAt = null;
    }
    let turn = firstTurn();
    let writes = 0;
    const recordsFile = join(directory, "records.json");
    const ledgerFile = join(directory, "ledger.json");
    let service;
    const interceptTransport =
        hooks.transport ?? ((packet, desktop, forward) => forward(packet, desktop));
    const interceptSidebar = hooks.sidebar ?? ((command, forward) => forward(command));

    function reopen() {
        const records = createBoardRecords(recordsFile);
        const storage = boardStorageChannels(directory, hooks.surface ?? "desktop");
        const ledger = storage.get("codex-enhancer:board-ledger");
        const desktop = createDesktopConnection({
            bootstrap: () => ({ catalogHostIds: [host] }),
            send: async (request) => interceptTransport(request, desktop, transport),
            sidebar: async (command) => interceptSidebar(command, sidebar),
        });
        service = createBoardService(desktop, {
            load: async (key) => ({ records: records.account(key), legacyCachedCards: [] }),
            save: async (update) => records.write(update),
            loadLedger: async (key) => ledger(key),
            writeLedger: async (key, update) => ledger(key, update),
            settleLedger: async (key, settlement) =>
                storage.get("codex-enhancer:board-ledger-settlement")(key, settlement),
            settings: async () => ({ ...defaults, mode: "legacy", ...hooks.settings }),
            closePage: () => assert.fail("模型路径意外关闭看板"),
            authority: (key) => assert.equal(key, account),
            updateStatus: async () => assert.fail("模型路径意外尝试更新"),
            proof: () => {},
        });
    }

    function transport({ hostId, request }, desktop) {
        assert.equal(hostId, host);
        const page = (data) => ({ data: structuredClone(data), nextCursor: null });
        let result;
        switch (request.method) {
            case "thread/list":
                result = page(request.params.archived ? [] : [thread]);
                break;
            case "project/list":
            case "thread/loaded/list":
                result = page([]);
                break;
            case "thread/turns/list":
                assert.equal(request.params.threadId, threadId);
                result = page([turn]);
                break;
            case "thread/read":
                assert.equal(request.params.threadId, threadId);
                result = { thread: structuredClone(thread) };
                break;
            default:
                assert.ok(hostTasks, `模型路径意外发送 ${request.method}`);
                result = taskFiles(request.method, request.params, directory);
        }
        desktop.receive({ type: "mcp-response", hostId, message: { id: request.id, result } });
    }

    function sidebar(command) {
        if (command.kind === "context") return { ...identity, sections: sections };
        if (hostTasks && command.kind === "data-home") return directory;
        if (command.kind === "side-chat-links") return { kind: "available", links: [] };
        assert.equal(command.kind, "move");
        assert.equal(command.accountId, identity.accountId);
        assert.equal(command.userId, identity.userId);
        assert.equal(command.hostId, host);
        assert.equal(command.threadId, threadId);
        const current = sections.find(
            ({ hostSectionIds }) => hostSectionIds[host] === thread.section.id,
        );
        assert.equal(command.from, current?.id);
        place(sections.find(({ id }) => id === command.to));
        writes += 1;
    }

    function place(target, enteredAt = Date.now() / 1000) {
        assert.ok(target, "目标分区不存在");
        target.hostSectionIds[host] ??= replica(target.id.slice("section-".length));
        thread.section = { id: target.hostSectionIds[host], name: target.name };
        thread.sectionEnteredAt = enteredAt;
    }

    function manualRequest(state, current) {
        if (!hostTasks) return state === current ? { intent: "save-note" } : { state };
        if (state === "deferred") return { intent: "defer", deferReason: "验收搁置原因" };
        if (state === current) return { intent: "save-note" };
        if (current === "deferred" && state === "review") return { intent: "resume-automatic" };
        return { state };
    }

    async function step(event, clock) {
        if (event === "restart") {
            reopen();
            await service.refresh();
        } else if (event === "view") {
            service.snapshot();
        } else if (event.startsWith("manual:")) {
            const { id, version, inputVersion, sectionVersion, state: current } = card();
            const state = event.slice("manual:".length);
            const request = manualRequest(state, current);
            const deferReason = state === "deferred" ? "验收搁置原因" : undefined;
            const result = await service.update({
                id,
                version,
                inputVersion,
                sectionVersion,
                ...request,
                note: "人工备注",
                ...(!hostTasks && deferReason && { deferReason }),
            });
            assert.equal(result.ok, true);
            assert.equal(result.session.deferReason, deferReason);
            assert.deepEqual(result.session, card());
        } else {
            const { status, turn: observedTurn } = observation(event, clock);
            thread.status = status;
            thread.updatedAt = clock;
            turn = observedTurn;
            service.notice(host, threadId);
            await service.refresh();
        }
    }

    function card() {
        const snapshot = service.snapshot();
        assert.equal(snapshot.sessions.length, 1);
        const [card] = snapshot.sessions;
        assert.equal(card.threadId, threadId);
        assert.equal(card.hostId, host);
        return card;
    }

    function flow() {
        const { state, manual, note, version } = card();
        return { state, manual, note, version };
    }

    function persisted() {
        const files = [recordsFile, ledgerFile].map((path) =>
            existsSync(path) ? readFileSync(path, "utf8") : null,
        );
        return { files, writes, ...(hostTasks && { taskJournal: taskJournal(directory) }) };
    }

    reopen();
    return {
        get service() {
            return service;
        },
        reopen,
        nativeMove: async (state, enteredAt) => {
            place(
                sections.find(({ id }) => id === section(state)),
                enteredAt,
            );
            await service.refresh();
        },
        step,
        card,
        flow,
        persisted,
    };
}
