import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync as read } from "node:fs";
import { createRequire } from "node:module";
import { buildSync } from "esbuild";
const load = createRequire(process.cwd() + "/package.json");
const { probeOfficial } = load("./dist/installer/official/launch.js");
const { withOfficialAttachment, evaluate } = load("./dist/installer/official/attach.js");
const dir = process.env.HOME + "/.local/share/codex-enhancer/official/state";
const sha = (x) => createHash("sha256").update(x).digest("hex");
const json = (name) => JSON.parse(read(dir + "/" + name));
assert.equal(process.argv[2], "--read-existing");
const seconds = Number(process.argv[3] ?? 0);
assert.ok(Number.isInteger(seconds) && seconds >= 0 && seconds <= 240);
const build = "5bd861060bc9b6e195b392b5d400358c588e16884948af171eb443cbd5b9f323";
assert.equal(sha(read("/usr/lib/chatgpt/resources/webview.asar")), build);
const current = json("releases/active.json").current;
assert.match(current, /^[0-9a-f]{64}$/);
const release = dir + "/releases/" + current;
assert.equal(sha(read(release + "/release.json")), current);
const pid = json("session-board/board-service.json").pid;
assert.ok(
    read(`/proc/${pid}/cmdline`, "utf8")
        .split("\0")[1]
        .startsWith(release + "/dist/"),
);
const version = JSON.parse(read(release + "/release.json")).version;
const profile = dir + "/official",
    app = await probeOfficial(undefined, profile);
assert.ok(app.running && app.port && app.pages.length === 1);
const code = buildSync({
    stdin: {
        contents: `export {cloudActivity,isLoadedCloudActivity} from './src/extensions/cloud-activity.ts'`,
        resolveDir: process.cwd(),
    },
    write: false,
    format: "iife",
    platform: "browser",
    bundle: true,
    globalName: "prod",
}).outputFiles[0].text;
async function sample(prod, seconds) {
    const script = document.querySelector('script[type=module][src*="/assets/348410."]');
    if (
        location.origin !== "app://-" ||
        window !== window.top ||
        !script ||
        new URL(script.src).origin !== location.origin
    )
        throw Error("page");
    const c = (await import(script.src)).__webpack_require__.c;
    const { scope: s, abortController: life } = c.iDH4.exports.lv();
    const a = c.Kktf.exports,
        p = c.p0Ph.exports,
        st = c.PFzG.exports,
        auth = c.SPnB.exports;
    const account = s.get(auth.chatGptAuthenticatedAccountId$),
        user = s.get(auth.chatGptAuthenticatedUserId$);
    const present = (get) =>
        !life.signal.aborted &&
        account &&
        user &&
        get(auth.chatGptAuthenticatedAccountId$) === account &&
        get(auth.chatGptAuthenticatedUserId$) === user;
    if (!present(s.get)) throw Error("access");
    const hostId = "chatgpt:" + account + ":" + user;
    const catalog = c.GaA7.exports.appServices.localThreadCatalog;
    const revision = async () => {
        const v = (await catalog.readStatus()).hosts.filter((h) => h.hostId === hostId);
        if (v.length !== 1 || !Number.isSafeInteger(v[0].revision)) throw Error("host");
        return v[0].revision;
    };
    const rev = await revision(),
        listed = [
            ...new Set(
                s
                    .get(a.mD)
                    .map((k) => s.get(a.jS, k))
                    .filter(Boolean),
            ),
        ];
    const ids = new Map(),
        refs = new Map([
            ["41a55df340b4", "C"],
            ["c035fba0e6f8", "W"],
            ["79155cfbe706", "W2"],
        ]);
    for (const id of listed) {
        const hash = [
            ...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id))),
        ]
            .map((n) => n.toString(16).padStart(2, "0"))
            .join("");
        if (refs.has(hash.slice(0, 12))) ids.set(id, refs.get(hash.slice(0, 12)));
    }
    const hits = [];
    let cursor,
        pages = 0;
    do {
        if (!present(s.get) || ++pages > 20) throw Error("scope");
        const page = await catalog.readPage({
            hostId,
            sourceHistory: false,
            limit: 100,
            sortKey: "updated_at",
            ...(cursor && { cursor }),
        });
        for (const x of page.entries)
            if (ids.has(x.threadId) && x.hostId === hostId && x.sourceKind === "chatgpt")
                hits.push(x);
        cursor = page.nextCursor;
    } while (cursor);
    if (!present(s.get) || rev !== (await revision())) throw Error("revision");
    const targets = hits.filter(
        (x) =>
            hits.filter((y) => x.threadId === y.threadId).length === 1 &&
            x.conversationOrigin === (ids.get(x.threadId) === "C" ? null : "tpp"),
    );
    const same = (x, y) => x != null && x === y;
    const aliases = new Map();
    function alias(id) {
        if (id == null) return null;
        if (!aliases.has(id)) aliases.set(id, aliases.size + 1);
        return aliases.get(id);
    }
    function inspect(get, row, whole) {
        const id = row.threadId,
            read = (k) => get(k, id),
            sample = ids.get(id);
        if (!read(a.fl) || read(a.jS) !== id || read(a.uh) !== row.conversationOrigin)
            return { sample, usable: false };
        const key = get(c.aFoA.exports.CL, id) ?? id;
        if ((get(p.un, key) ?? null) !== (row.projectId ?? null)) return { sample, project: false };
        const map = read(a.Jv),
            node = read(a.Od),
            r = read(a.rG),
            i = read(a.i4),
            ms = get(p.MS, key),
            lt = read(a.LT),
            fy = read(a.fY),
            gen = read(st.R1);
        const chain = [],
            seen = new Set();
        let k = node;
        while (k != null) {
            if (!map[k] || seen.has(k) || seen.size >= 5000) throw Error("branch");
            seen.add(k);
            if (map[k].message) chain.push(map[k].message);
            k = map[k].parent;
        }
        chain.reverse();
        const prompts = chain.flatMap((m, j) =>
            m.author.role === "user" && !m.metadata?.is_visually_hidden_from_conversation
                ? [j]
                : [],
        );
        const u = chain[prompts.at(-1)],
            end = chain.at(-1),
            m = end?.metadata ?? {};
        const out = {
            sample,
            refs: {
                u: alias(u?.id),
                last: alias(end?.id),
                tree: alias(node),
                prompt: alias(fy?.promptMessageId),
                submission: alias(fy?.requestId),
                stream: alias(lt),
                ms: alias(ms),
                completion: alias(r?.streamRequestId),
                result: alias(i?.requestId),
                terminal: alias(i?.terminalMessageId),
                generation: alias(gen),
                handler: !!c.bGxe.exports.G2.get(lt),
                active: alias(read(a.Jp)?.requestId),
            },
            raw: get(p.Ss, key),
            pending: !!read(a.HZ),
            handoff: m.trigger_async_ux === true,
            success: end?.status === "finished_successfully",
            endTurn: end?.end_turn === true,
            complete: m.is_complete === true,
            mode: row.conversationOrigin ? "work" : "chat",
            F1: read(a.F1),
            H: read(a.H),
            xG: read(a.xG),
            async: read(a.r4),
            optimistic: !!read(a.iU),
            lt: lt != null,
            jp: !!read(a.Jp),
            rG: r?.status ?? null,
            i4: i?.result ?? null,
            hasMS: ms != null,
            sameStream: same(r?.streamRequestId, i?.requestId) && same(ms, i?.requestId),
            explicitFinal: same(i?.terminalMessageId, node),
            fyPrompt: same(fy?.promptMessageId, u?.id),
            fyIsStream: same(fy?.requestId, ms),
            fyIsPrompt: same(fy?.requestId, u?.id),
            generationIsStream: same(gen, ms),
            generationIsPrompt: same(gen, u?.id),
            generationIsTurn: same(gen, m.working_turn_id),
            ltIsMS: same(lt, ms),
            inputPosition: prompts.length,
            nodesOnPath: chain.length,
            selected: same(node, end?.id),
            hasTime: end?.update_time != null,
        };
        const split = prompts.map((b, z) => [b, prompts[z + 1] ?? chain.length]);
        const inspectTurn = ([b, n]) => {
            const path = chain.slice(0, n),
                item = path.at(-1),
                prompt = path[b],
                meta = item.metadata ?? {},
                first = prompt.metadata ?? {};
            const test = (arr) => {
                const x = c.CG6G.exports.X(arr, prompt.id, new Set());
                return [x?.outcome ?? null, same(x?.message?.id, item.id)];
            };
            const testP = (tree) => {
                const act = prod.cloudActivity({ mapping: tree, current_node: item.id }, false);
                return [
                    act?.phase?.state ?? null,
                    !!act && prod.isLoadedCloudActivity(act, { turnId: prompt.id, terminal: true }),
                ];
            };
            const mask = { ...item, update_time: null };
            const replaced = [...path.slice(0, -1), mask];
            const scrub = { ...map, [item.id]: { ...map[item.id], message: mask } };
            const matches = path
                .slice(b)
                .some((x) => [x.id, ...Object.values(x.metadata ?? {})].some((k) => same(ms, k)));
            return {
                kind: ["assistant", "tool", "user"].includes(item.author.role)
                    ? item.author.role
                    : "other",
                successful: item.status === "finished_successfully",
                end: item.end_turn === true,
                channel: item.channel === "final",
                visible: !meta.is_visually_hidden_from_conversation,
                isComplete: typeof meta.is_complete === "boolean" ? meta.is_complete : null,
                stop: meta.finish_details?.type === "stop",
                time: item.update_time != null,
                working: same(first.working_turn_id, meta.working_turn_id),
                exchange: same(first.turn_exchange_id, meta.turn_exchange_id),
                streamFieldMatch: matches,
                native: test(path),
                maskedNative: test(replaced),
                loaded: testP(map),
                maskedLoaded: testP(scrub),
                excluded: c.CG6G.exports.X(path, prompt.id, new Set([item.id]))?.outcome ?? null,
            };
        };
        if (whole) {
            const ack = get(p.Dm, key)?.[u?.id];
            let path = node,
                linear = true,
                span = 0;
            for (let prev = null; path != null && span < 500; ) {
                const v = map[path];
                if (
                    !v ||
                    v.id !== path ||
                    v.message?.id !== path ||
                    !Array.isArray(v.children) ||
                    v.children.length !== (prev ? 1 : 0) ||
                    (prev && v.children[0] !== prev)
                ) {
                    linear = false;
                    break;
                }
                span++;
                if (path === u?.id) break;
                prev = path;
                path = v.parent;
            }
            out.shape = {
                directKey: key === id,
                clientKeyPresent: !!ack,
                directAck: !!get(p.Dm, id)?.[u?.id],
                directMS: same(get(p.MS, id), ms),
                linearToInput: linear && path === u?.id,
                span,
                ackNonOptimistic: ack?.isOptimistic === false,
                omittedZero: ack?.omittedErrorChildCount === 0,
                submissionReady: fy?.isTemporaryChat === false && fy.retryPending === false,
                streamUUID: typeof ms === "string" && /^[a-f0-9-]{36}$/i.test(ms),
                hzNull: read(a.HZ) === null,
                wbFalse: read(a.Wb) === false,
                errorNull: read(a.gh) === null,
                attemptPresent: gen != null,
                blocking: !!read(c.J3Mi.exports.T4)?.nativeRequestMetadata?.is_blocking,
                previewAlreadyLoaded: !!c.qoBe,
                selectedClassification:
                    c.CG6G.exports.X(read(c.CTBG.exports.g4), u?.id, new Set())?.outcome ?? null,
            };
            out.turns = split.map(inspectTurn);
            out.detail = s.queryClient
                .getQueryCache()
                .getAll()
                .filter((q) => q.queryKey[0] === "chatgpt-conversation" && q.queryKey[1] === id)
                .map((q) => ({
                    ok: q.state.status === "success" && !q.state.isInvalidated,
                    sameHead: q.state.data?.current_node === node,
                    sameDirectory:
                        Math.abs(q.state.data?.update_time - row.sourceUpdatedAt) < 0.0011,
                }));
        }
        return out;
    }
    async function oldMatches() {
        const keys = new Map([
                ["820a49a48312", "C"],
                ["2755c72b9503", "W"],
            ]),
            result = [];
        for (const row of targets) {
            if (!present(s.get)) throw Error("lost");
            const id = row.threadId,
                map = s.get(a.Jv, id),
                head = s.get(a.Od, id);
            let count = 0;
            for (let j = head; j != null && map?.[j] && ++count <= 5000; j = map[j].parent) {
                const m = map[j].message;
                if (
                    !m?.id ||
                    m.author?.role !== "assistant" ||
                    m.channel !== "final" ||
                    !m.end_turn
                )
                    continue;
                const digest = [
                    ...new Uint8Array(
                        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(m.id)),
                    ),
                ]
                    .map((n) => n.toString(16).padStart(2, "0"))
                    .join("");
                if (keys.get(digest.slice(0, 12)) === ids.get(id))
                    result.push({
                        sample: ids.get(id),
                        older: head !== j,
                        hasUpdate: m.update_time != null,
                        ok: m.status === "finished_successfully",
                    });
            }
        }
        return result;
    }
    const earlier = await oldMatches();
    if (!present(s.get)) throw Error("changed");
    const started = performance.now(),
        before = targets.map((x) => inspect(s.get, x, true)),
        changes = [];
    let prior = "",
        reads = 0,
        revoked = false,
        stop;
    if (seconds && targets.length)
        try {
            stop = s.watch(({ get }) => {
                if (
                    revoked ||
                    performance.now() - started > seconds * 1000 + 5000 ||
                    !present(get)
                ) {
                    revoked = true;
                    return;
                }
                const row = targets.map((x) => inspect(get, x, false)),
                    line = JSON.stringify(row);
                reads++;
                if (line !== prior && changes.length < 240)
                    changes.push({ ms: Math.round(performance.now() - started), row });
                prior = line;
            });
            await new Promise((ok) => setTimeout(ok, seconds * 1000));
        } finally {
            stop?.();
        }
    const accessStable = !revoked && !!present(s.get),
        catalogStable = rev === (await revision()),
        valid = accessStable && catalogStable && !!present(s.get);
    return {
        earlier,
        accessStable,
        catalogStable,
        pages,
        listed: listed.length,
        valid,
        readCount: reads,
        durationMs: Math.round(performance.now() - started),
        before,
        changes,
        after: valid ? targets.map((x) => inspect(s.get, x, false)) : [],
        listenerDetached: !!stop,
    };
}
await withOfficialAttachment(
    app.launch.pid,
    async ({ connection }) => {
        const at = new Date().toISOString();
        const result = await evaluate(
            connection,
            `(async()=>{${code}\nreturn (${sample.toString()})(prod,${seconds})})()`,
            (seconds + 30) * 1000,
        );
        console.log(JSON.stringify({ at, build, version, manifest: current, ...result }));
    },
    app.pages[0].id,
    profile,
);
