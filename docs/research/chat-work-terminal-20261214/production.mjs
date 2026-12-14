import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { id, user, frame } from "./cases.mjs";
const root = process.cwd(),
    require = createRequire(root + "/package.json");
export const version = require("./package.json").version;
const load = (path) => require(`./dist/${path}.js`);
const { entry, workspace } = await import(
    pathToFileURL(root + "/acceptance/session-directory.mjs")
);
const { cloudWorld } = load("extensions/desktop/cloud");
const { loadedConflict, readCurrentCloudActivity, readLoadedCloudActivity, loadedBranchSignals } =
    load("extensions/desktop/cloud-loaded-activity");
const { createCloudBoard } = load("runtime/board/authority/ports/window");
const { createBoardAuthority } = load("runtime/board/authority/ports/host");
const { saveCloudWorkspace } = load("runtime/board/authority/storage");
const { observeCloudRecord, decideCloudWrite, cloudManagementState } = load("extensions/lifecycle");
const { cloudActivity } = load("extensions/cloud-activity");
const { confirmedCloudArchiveTurn, validateCloudChange } = load(
    "extensions/desktop/cloud-mutation",
);
const account = workspace("test"),
    { accountScope } = account,
    hostId = "chatgpt:test:user";
const base = { accountScope, states: { in_progress: 1, review: 1, blocked: 1 }, sessions: [] };
const noCloud = () => assert.fail("Unexpected native action or network access");
const now = Date.now;
let offset = 0;
export async function withTestClock(run) {
    Date.now = () => now() + offset;
    try {
        return await run();
    } finally {
        Date.now = now;
    }
}
export function running(source) {
    const x = frame(source, {}, false);
    return {
        ...x,
        node: user.id,
        mapping: { [user.id]: { id: user.id, message: user, parent: null, children: [] } },
        LT: id(4),
        MS: null,
        rG: null,
        i4: null,
        raw: "streaming",
        page: true,
        cache: "absent",
    };
}
export function stage(x) {
    return {
        ...x,
        node: id(3),
        raw: "streaming",
        LT: id(4),
        async: null,
        MS: null,
        rG: null,
        i4: null,
    };
}
export async function visit(source, work) {
    const folder = mkdtempSync(join(tmpdir(), "turn-check-"));
    let observer, board, atoms, x, doc, access, latest;
    const cost = { localPages: 0, localStatus: 0, treeReads: 0, cloud: 0 };
    try {
        saveCloudWorkspace(folder, accountScope, true);
        const catalog = {
            readStatus: async () => {
                cost.localStatus++;
                return { hosts: [{ hostId, revision: 1, isComplete: true }] };
            },
            readPage: async (req) => {
                assert.equal(req.sourceHistory, false);
                cost.localPages++;
                return {
                    entries: [{ ...entry(x.session, source), hostId, asyncStatus: x.async }],
                    nextCursor: null,
                };
            },
        };
        function queries() {
            if (x.cache === "absent") return [];
            const exact = x.cache === "exact";
            const data = {
                conversation_id: x.session,
                conversation_origin: x.origin,
                update_time: exact ? 20 : 5,
                is_archived: false,
                async_status: x.async,
                mapping: exact ? (x.detail?.mapping ?? x.mapping) : {},
                current_node: exact ? (x.detail?.node ?? x.node) : null,
            };
            return [
                {
                    queryKey: ["chatgpt-conversation", x.session],
                    state: { status: "success", fetchStatus: "idle", isInvalidated: false, data },
                },
            ];
        }
        const scope = {
            get: (k) => {
                if (k === atoms.Jv) cost.treeReads++;
                return k.value;
            },
            queryClient: { getQueryCache: () => ({ getAll: queries }) },
        };
        function reset() {
            const { cloud, storage } = createBoardAuthority(folder, "desktop");
            doc = {};
            const records = storage.get("codex-enhancer:cloud-board-records");
            access = (request) => records(async () => account, request, undefined, doc);
            atoms = Object.fromEntries(
                "jS mD fl Jv Od H xG iU Dm uh zn MS fY LT i4 rG F1 r4 Wb HZ gh"
                    .split(" ")
                    .map((k) => [k, { value: null }]),
            );
            observer = loadedBranchSignals(scope, atoms);
            const desktop = {
                cloud(cmd, owner) {
                    const command = { ...owner, ...cmd, kind: "cloud" };
                    const read = async () => {
                        const inspect = readCurrentCloudActivity ?? readLoadedCloudActivity;
                        const result = await cloudWorld(
                            command,
                            scope,
                            noCloud,
                            () => {},
                            noCloud,
                            catalog,
                            () => true,
                            x.page
                                ? () => {
                                      const activity = inspect(scope, atoms, x.session);
                                      return {
                                          id: x.session,
                                          activity,
                                          ...(!activity && loadedConflict
                                              ? {
                                                    conflict: loadedConflict(
                                                        scope,
                                                        atoms,
                                                        x.session,
                                                    ),
                                                }
                                              : {}),
                                      };
                                  }
                                : undefined,
                            observer,
                        );
                        latest = result.conversations?.[0];
                        return result;
                    };
                    return cloud.desktop(command, read, doc);
                },
            };
            board = createCloudBoard(desktop, { owner: () => account, load: access, save: access });
        }
        function present(data, native = {}) {
            x = data;
            const related = x.start?.turn ?? user.id;
            const fields = {
                jS: x.session,
                mD: [x.session],
                fl: !!x.mapping,
                Jv: x.mapping,
                Od: x.node,
                H: native.H ?? x.raw === "streaming",
                xG: native.xG ?? x.raw === "streaming",
                iU: x.optimistic ? x.turn : null,
                Dm: { [x.turn]: { isOptimistic: x.optimistic, omittedErrorChildCount: 0 } },
                uh: x.origin,
                zn: null,
                MS: x.MS,
                fY: {
                    promptMessageId: related,
                    requestId: related,
                    retryPending: false,
                    isTemporaryChat: false,
                },
                LT: x.LT,
                i4: x.i4,
                rG: x.rG,
                F1: native.F1 ?? x.raw,
                r4: x.async,
                Wb: false,
                HZ: null,
                gh: null,
            };
            for (const [key, v] of Object.entries(fields)) atoms[key].value = v;
            observer.bound?.signal?.(x.session, scope, true);
        }
        async function snap(input, native, ms = 0) {
            offset += ms;
            const prior = { ...cost };
            present(input, native);
            const view = await board.snapshot(base, true, true);
            const card = view.sessions[0];
            assert.ok(card, "expected one non-archived test card");
            const record = (await access(accountScope))[card.id];
            return {
                column: card.state,
                execution: card.cloudExecution ?? null,
                archive: card.canArchive === true,
                version: record?.version ?? 0,
                stored: record?.execution?.state ?? null,
                time: record?.execution?.at ?? null,
                invalid: !!record?.cloudPhaseInvalidated,
                conflict: record?.cloudPhaseConflict ?? null,
                pending: !!latest?.activity?.pendingReply,
                checking: !!latest?.activity?.checkingReply,
                reads: cost.treeReads - prior.treeReads,
                pages: cost.localPages - prior.localPages,
            };
        }
        reset();
        return await work({ reset, snap, present, cost });
    } finally {
        rmSync(folder, { force: true, recursive: true });
    }
}
export async function runCase(x, native) {
    return visit(x.source, async ({ snap, present, reset, cost }) => {
        if (x.start) {
            const start = running(x.source);
            const started = await snap({ ...start, start: x.start });
            assert.equal(started.execution, "in_progress");
            if (x.mapping) present(stage(x));
            if (x.epoch !== x.start.epoch) reset();
        }
        const first = await snap(x, native);
        let final = first;
        if (first.checking || x.secondHead !== x.node) {
            const changed = x.secondHead !== x.node;
            final = await snap(changed ? { ...x, node: x.secondHead } : x, native, 1200);
        }
        return { first, final, cost };
    });
}
export function flow(source) {
    const t = frame(source, {}, true),
        u = frame(source, {}, false);
    const inspect = (x, running = false) =>
        cloudActivity({ mapping: x.mapping, current_node: x.node }, running);
    const place = (x, at = 30) =>
        decideCloudWrite(x, "fixture", { kind: "place", state: "deferred", at });
    const exec = (v, x) => observeCloudRecord(v, x, 0) ?? v;
    const nowRunning = inspect(running(source), true),
        finished = inspect(t),
        undated = inspect(u);
    const original = exec(undefined, nowRunning),
        end = exec(original, finished),
        manual = place(end);
    const patch = frame(source, {}, true);
    patch.mapping[id(3)].message.update_time = 40;
    const other = frame(source, {}, true);
    other.mapping[id(70)] = {
        ...other.mapping[id(3)],
        id: id(70),
        message: { ...other.mapping[id(3)].message, id: id(70) },
    };
    delete other.mapping[id(3)];
    other.mapping[id(2)].children = [id(70)];
    other.node = id(70);
    const next = frame(source, {}, true);
    next.mapping[id(11)] = { parent: id(3), message: { ...user, id: id(11), create_time: 31 } };
    next.node = id(11);
    const revision = exec(original, undated),
        history = exec(undefined, undated);
    const record = (v) => ({
        column: v ? cloudManagementState(v) : null,
        state: v?.execution?.state ?? null,
        time: v?.execution?.at ?? null,
        manual: !!v?.manual,
        version: v?.version ?? 0,
    });
    const check = (x) => ({
        origin: t.origin,
        archived: false,
        updatedAt: 20,
        id: t.session,
        activity: inspect(x),
    });
    const turn = confirmedCloudArchiveTurn(check(t));
    const allowed = (x) =>
        !validateCloudChange({ kind: "archive", archived: true, turn, updatedAt: 20 }, check(x));
    return {
        fromRunning: record(revision),
        fromEmpty: record(history),
        late: record(exec(history, finished)),
        drift: record(exec(end, inspect(patch))),
        afterUser: record(manual),
        lateOld: record(exec(manual, finished)),
        sameKeyChangedDate: record(exec(manual, inspect(patch))),
        afterNew: record(exec(manual, inspect(next, true))),
        laterSameInput: record(exec(place(original), undated)),
        laterSameInputTimed: record(exec(place(original, 15), finished)),
        repeated: record(exec(end, finished)),
        archive: {
            original: allowed(t),
            withoutTime: allowed(u),
            changedMessageSameTime: allowed(other),
            changedTime: allowed(patch),
        },
    };
}
