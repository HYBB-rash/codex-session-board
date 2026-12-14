import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { cloudWorld } from "../dist/extensions/desktop/cloud.js";
import {
    loadedBranchSignals,
    readCurrentCloudActivity,
} from "../dist/extensions/desktop/cloud-loaded-activity.js";
import { createBoardAuthority } from "../dist/runtime/board/authority/ports/host.js";
import { createCloudBoard, withCloudBoard } from "../dist/runtime/board/authority/ports/window.js";
import { saveCloudWorkspace } from "../dist/runtime/board/authority/storage.js";
import { createTaskSidebarBoard } from "../dist/runtime/board/task-sidebar.js";
import { sessionRevision } from "../dist/ui/session.js";
import { entry, workspace } from "./session-directory.mjs";

const account = workspace("test");
const { accountScope } = account;
const hostId = "chatgpt:test:user";
const base = {
    accountScope,
    states: { in_progress: 1, review: 1, blocked: 1, deferred: 1 },
    sessions: [],
};
const unexpected = () => assert.fail("unexpected network or non-cloud action");
export const [session, turn, output, request, attempt, answer, next] = Array.from(
    { length: 7 },
    () => crypto.randomUUID(),
);
export const prompt = {
    id: turn,
    author: { role: "user" },
    create_time: 10,
    status: "finished_successfully",
};
export function reply(metadata = {}, id = output, update_time = 21) {
    return {
        id,
        author: { role: "assistant" },
        status: "finished_successfully",
        recipient: "all",
        channel: "final",
        end_turn: true,
        create_time: 15,
        update_time,
        content: { parts: ["ok"] },
        metadata: { is_complete: true, finish_details: { type: "stop" }, ...metadata },
    };
}
export const question = {
    codex_request_user_input: {
        request_id: "q",
        is_blocking: true,
        status: "pending",
        question_ids: ["a"],
    },
};
export function frame(
    messages = [],
    { active = false, input = turn, stream = request, epoch = attempt } = {},
) {
    const path = [prompt, ...messages];
    const Jv = Object.fromEntries(
        path.map((message, i) => [
            message.id,
            {
                id: message.id,
                message,
                parent: path[i - 1]?.id ?? null,
                children: path[i + 1] ? [path[i + 1].id] : [],
            },
        ]),
    );
    return {
        Jv,
        Od: path.at(-1).id,
        H: active,
        xG: active,
        F1: active ? "streaming" : "idle",
        LT: active ? stream : null,
        R1: epoch,
        Dm: { [input]: { isOptimistic: false, omittedErrorChildCount: 0 } },
        fY: {
            requestId: input,
            promptMessageId: input,
            isTemporaryChat: false,
            retryPending: false,
        },
        MS: active ? null : stream,
        rG: active ? null : { status: "completed", streamRequestId: stream },
        i4: active ? null : { result: "completed", requestId: stream },
    };
}
export const live = (...messages) => frame(messages, { active: true });
function environment(t, folder = mkdtempSync(join(tmpdir(), "cloud-requests-"))) {
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    saveCloudWorkspace(folder, accountScope, true);
    const container = Object.assign(new EventTarget(), {
        matches: () => true,
        closest: () => null,
        isConnected: true,
        checkVisibility: () => true,
        shadowRoot: { querySelector: () => container },
    });
    let generation;
    const document = {
        querySelector: () => ({ getAttribute: () => generation }),
        querySelectorAll: () => [container],
    };
    for (const [name, value] of Object.entries({ document, CSS: { escape: String } })) {
        const prior = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { value, configurable: true });
        t.after(() =>
            prior
                ? Object.defineProperty(globalThis, name, prior)
                : Reflect.deleteProperty(globalThis, name),
        );
    }
    return {
        folder,
        container,
        activate(value) {
            generation = value;
        },
    };
}
function watchAtoms(atoms, scope, reactive) {
    const tracked = new Set();
    let update;
    if (reactive) {
        scope.watch = (listener) => {
            update = () => {
                tracked.clear();
                listener({
                    get(atom) {
                        tracked.add(atom);
                        return atom.value;
                    },
                });
            };
            update();
            return () => tracked.clear();
        };
    }
    return (value) => {
        let changed = false;
        for (const [name, v] of Object.entries(value)) {
            const atom = atoms[name];
            if (tracked.has(atom) && !isDeepStrictEqual(atom.value, v)) changed = true;
            atom.value = v;
        }
        return changed ? update : undefined;
    };
}
function client(source, tx, feedback, nativeReply, session, reactive) {
    const origin = source === "work" ? "tpp" : null;
    const key = {
        jS: session,
        mD: [session],
        fl: true,
        iU: null,
        zn: null,
        uh: origin,
        Wb: false,
        HZ: null,
        gh: null,
        r4: null,
        ...live(),
    };
    const atoms = Object.fromEntries(Object.entries(key).map(([k, value]) => [k, { value }]));
    const events = new EventTarget();
    let detail, summaryOnly;
    const cache = { getAll: () => (detail ? [detail] : []) };
    const scope = {
        get: (atom) => atom.value,
        queryClient: { getQueryCache: () => cache },
    };
    const publish = watchAtoms(atoms, scope, reactive);
    const branches = loadedBranchSignals(scope, atoms, nativeReply);
    const catalog = {
        readStatus: async () => ({ hosts: [{ hostId, revision: 1, isComplete: true }] }),
        async readPage(input) {
            assert.equal(input.sourceHistory, false);
            return { entries: [{ ...entry(session, source), hostId }], nextCursor: null };
        },
    };
    const resolve = () => ({
        Ad: () => true,
        Vv: () => null,
        V6: { value: "regular" },
        Kw: { value: "user" },
        MS: { value: false },
        eZ: () => true,
        q(_, id, target) {
            feedback.push(id);
            const result = tx({ conversationId: id, optimistic: target.optimistic }, target);
            void result.promise.then(target.onManualArchiveSuccess);
        },
    });
    function present(value, cached = false) {
        summaryOnly = value === "summary";
        if (summaryOnly) {
            detail = undefined;
            return;
        }
        const changed = publish(value);
        const snapshot = cached === true ? value : cached;
        const data = {
            conversation_id: session,
            conversation_origin: origin,
            update_time: 20,
            is_archived: false,
            mapping: snapshot.Jv,
            current_node: snapshot.Od,
        };
        detail = cached
            ? {
                  queryKey: ["chatgpt-conversation", session],
                  state: { status: "success", fetchStatus: "idle", isInvalidated: false, data },
              }
            : undefined;
        if (!reactive) branches.bound.signal(session, scope, true);
        else changed?.();
    }
    function run(command) {
        const visible = () =>
            detail || summaryOnly
                ? undefined
                : { id: session, activity: readCurrentCloudActivity(scope, atoms, session) };
        return cloudWorld(
            command,
            scope,
            resolve,
            () => {},
            unexpected,
            catalog,
            () => true,
            visible,
            summaryOnly ? undefined : branches,
            events,
        );
    }
    return { present, run, branches, events };
}
export function installation(t, source, nativeReply, stages = {}) {
    const { folder, container, activate } = environment(t, stages.folder);
    const calls = [];
    const feedback = [];
    t.after(() => assert.deepEqual(feedback, calls));
    function tx({ conversationId, optimistic }, target) {
        stages.feedback?.(target);
        calls.push(conversationId);
        assert.equal(optimistic, false);
        assert.equal(conversationId, stages.session ?? session);
        return { promise: Promise.resolve("archived") };
    }
    function window(host = createBoardAuthority(folder, "desktop", stages.events)) {
        const doc = {};
        const records = host.storage.get("codex-enhancer:cloud-board-records");
        const access = (body) => records(async () => account, body, undefined, doc);
        const { present, run, branches, events } = client(
            source,
            tx,
            feedback,
            nativeReply,
            stages.session ?? session,
            stages.reactive,
        );
        const desktop = {
            context: async () => account,
            async cloud(cmd, owner) {
                const command = { ...owner, ...cmd, kind: "cloud" };
                if (cmd.action === "change" && stages.archive) await stages.archive();
                return host.cloud.desktop(
                    command,
                    async (script) => {
                        if (cmd.action === "observed-blocker" && stages.capture)
                            await stages.capture();
                        const payload = script
                            .split("\nreturn enhancerDesktopWorld.desktopWorld(")
                            .at(-1);
                        const value = await run(JSON.parse(payload.slice(0, -6)));
                        await stages.read?.(cmd, value);
                        return value;
                    },
                    doc,
                );
            },
        };
        const watch = crypto.randomUUID();
        let committed;
        events.addEventListener(`${watch}:blocker`, ({ detail: id }) => {
            committed = desktop.cloud({ action: "observed-blocker", id, watch }, account);
        });
        const board = createCloudBoard(desktop, {
            watch,
            owner: () => account,
            load: access,
            save: access,
            ...(stages.trackPending && {
                pendingWrites: (scope) => host.cloud.pending(scope, async () => account),
                readConfirmation: (scope, revision) =>
                    host.cloud.confirmation(scope, revision, async () => account),
            }),
        });
        const common = { accountScope: () => accountScope, cloudAccount: () => account };
        const submit = withCloudBoard(board, common, unexpected, crypto.randomUUID());
        const sidebar = createTaskSidebarBoard(common, board, undefined, container);
        async function read(value, cache) {
            present(value, cache);
            const [card] = (await board.snapshot(base, true, true)).sessions;
            assert.ok(card);
            const record = (await access(accountScope))[card.id];
            return { card, record };
        }
        async function archive(route, { card }) {
            activate(board.generation());
            const { id, updatedAt, sectionVersion, cloudArchiveTurn } = card;
            const body = {
                id,
                updatedAt,
                sectionVersion,
                cloudArchiveTurn,
                attemptId: crypto.randomUUID(),
            };
            if (route === "sidebar") return sidebar.archive(body, card);
            return submit("/api/archive", body);
        }
        function place({ card }, cloudState) {
            return board.edit(base, {
                ...sessionRevision(card),
                intent: "set-cloud-state",
                cloudState,
                note: "retain",
            });
        }
        return {
            present,
            read,
            archive,
            observeUndo: (detail) => board.observeArchiveUndo(detail.generation, detail.id),
            pending: () => host.cloud.pending(accountScope, async () => account),
            snapshot: (force = true) => board.snapshot(base, force, true),
            receive: board.receiveConfirmation,
            place,
            defer: (snapshot) => place(snapshot, "deferred"),
            saved: async () => Object.values(await access(accountScope))[0],
            notify() {
                events.dispatchEvent(new CustomEvent(`${watch}:blocker`, { detail: session }));
                return committed;
            },
            committed: () => committed,
            observer: branches.bound,
            peer: () => window(host),
        };
    }
    return { window, calls, feedback, folder };
}
export function facts({ card, record }) {
    return [
        card.state,
        card.cloudExecution ?? null,
        record?.execution?.state ?? null,
        record?.execution?.terminal ?? null,
        !!card.canArchive,
    ];
}
export const running = ["in_progress", "in_progress", "in_progress", false, true];
export const waiting = ["blocked", "blocked", "blocked", false, true];
export const complete = ["review", "review", "review", true, true];

const form = {
    codex_request_user_input_async: {
        item_id: "item",
        questions: [{ title: "First" }, { title: "Second" }],
    },
};
const approval = (body) => ({
    ...reply({ jit_plugin_data: { from_server: { type: "confirm_action", body } } }),
    author: { role: "tool" },
});
export const requests = {
    question: reply(question),
    async: reply(form),
    approval: approval({ actions: [{ type: "allow" }] }),
    mcp: approval({ codex_mcp_elicitation: { status: "pending" } }),
};
export function response(kind, action = "correct", id = answer) {
    const wrong = action === "wrong";
    const target_message_id = wrong ? next : output;
    const metadata = { is_visually_hidden_from_conversation: true };
    const message = { id, author: { role: "user" }, status: "finished_successfully", metadata };
    if (kind === "question")
        metadata.codex_request_user_input_response = { request_id: wrong ? "other" : "q" };
    if (kind === "approval")
        metadata.jit_plugin_data = { from_client: { type: "allow", target_message_id } };
    if (kind === "mcp")
        metadata.codex_mcp_elicitation_response = { target_message_id, action: "accept" };
    if (kind === "async") {
        const indexes = action === "partial" ? [0] : [0, 1];
        const values = indexes.map((i) => ({
            questionItemId: JSON.stringify([
                "request_user_input_async",
                wrong ? "other" : "item",
                i,
            ]),
            question: "test",
            answer: "private reply",
        }));
        message.content = {
            parts: [
                `<send_user_message_question_reply>${JSON.stringify(values)}</send_user_message_question_reply>`,
            ],
        };
    }
    return message;
}
