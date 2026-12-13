import { home, log, ms, tag } from "./client.mjs";
import { createDesktopConnection } from "./dist/extensions/desktop/connection.js";
import { emptyLedger } from "./dist/extensions/ledger.js";
import { createBoardService } from "./dist/extensions/service.js";
import { defaults } from "./dist/extensions/settings.js";

globalThis.window = globalThis;
function connect(peers, owner, calls, issues) {
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: Object.keys(peers) }),
        sidebar: async ({ kind }) => {
            if (kind === "context") return owner;
            if (kind === "data-home") return home;
            if (kind === "side-chat-links") return { kind: "available", links: [] };
            if (kind === "todo-native-status") return false;
            if (kind === "project-registry")
                return { entries: [], canCreate: true, canEdit: true, canRemove: true };
            throw Error(kind);
        },
        async send({ hostId, request: { id, method, params } }) {
            const call = {
                ms: ms(),
                hostId,
                method,
                thread: tag(params.threadId),
                archived: params.archived,
            };
            calls.push(call);
            try {
                const result = await peers[hostId].rpc(method, params);
                call.dt = ms() - call.ms;
                call.bytes = Buffer.byteLength(JSON.stringify(result));
                desktop.receive({ type: "mcp-response", hostId, message: { id, result } });
            } catch (e) {
                issues.push(method);
                desktop.receive({
                    type: "mcp-response",
                    hostId,
                    message: { id, error: { message: e.message, code: e.code } },
                });
            }
        },
    });
    return desktop;
}
export function makeBoard(peers, options = {}) {
    const calls = [],
        issues = [],
        changes = [];
    const owner = { accountId: options.account ?? "lab", userId: "user", sections: [] };
    const desktop = connect(peers, owner, calls, issues);
    const service = createBoardService(desktop, {
        load: async () => ({ records: {}, legacyCachedCards: [] }),
        loadLedger: async () => emptyLedger(),
        settings: async () => ({ ...defaults, taskState: "host", ...options.settings }),
        authority() {},
        proof() {},
    });
    countChanges(service, changes);
    async function sample(who, phase, threadId) {
        calls.length = 0;
        await service.refresh();
        const s = service.snapshot();
        const card =
            s.sessions.find((t) => t.threadId === threadId) ??
            s.recoveringSessions.find((t) => t.threadId === threadId || t.id === threadId);
        log("board", {
            who,
            phase,
            thread: tag(threadId),
            state: card?.state ?? (card ? "recovery" : "missing"),
            lastState: card?.lastState,
            version: card?.version,
            canArchive: card?.canArchive,
            canDefer: card?.canDefer,
            n: s.sessions.length,
            recovery: s.recoveringSessions.length,
            errors: issues.splice(0),
            cost: counts(calls),
        });
    }
    return {
        service,
        desktop,
        calls,
        changes,
        issues,
        sample,
    };
}
export function counts(calls) {
    const c = {};
    for (const { method, archived } of calls) {
        const key = archived ? "archiveList" : method;
        c[key] = (c[key] ?? 0) + 1;
    }
    return c;
}

function countChanges(service, changes) {
    service.subscribe(({ sessions, recoveringSessions }) => {
        const observation = { n: sessions.length, recovery: recoveringSessions.length };
        if (
            changes.at(-1)?.n !== observation.n ||
            changes.at(-1)?.recovery !== observation.recovery
        )
            changes.push({ ms: ms(), ...observation });
    });
}
