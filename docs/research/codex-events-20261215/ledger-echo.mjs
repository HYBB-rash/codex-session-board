import { basename, dirname } from "node:path";
import { log, ms } from "./client.mjs";
export async function verifiedEcho(
    { b, known, probes, owner, threadId, project, phase },
    { params: { watchId, changedPaths } },
) {
    if (!b.calls.some((c) => c.watch === watchId)) return false;
    const here = project(b);
    const paths = changedPaths.filter((path) => !basename(path).startsWith("."));
    if (paths.length !== 1 || !here.version) return false;
    const path = paths[0],
        dir = dirname(path),
        identity = `${dir}/identity`;
    if (
        basename(path) !== `${threadId}.${here.version}.json` ||
        !known.has(path) ||
        !known.has(identity)
    )
        return false;
    const sample = async (method, path) => {
        probes.push({ method, ms: ms() });
        return owner.rpc(method, { path });
    };
    const [names, id, data] = await Promise.all([
        sample("fs/readDirectory", dir),
        sample("fs/readFile", identity),
        sample("fs/readFile", path),
    ]);
    const sameHead =
        names.entries.some((x) => x.isFile && x.fileName === basename(path)) &&
        !names.entries.some(
            ({ fileName: name }) =>
                name.startsWith(`${threadId}.`) &&
                (!name.endsWith(".json") || Number(name.split(".")[1]) > here.version),
        );
    const equal = known.get(identity) === id.dataBase64 && known.get(path) === data.dataBase64;
    log("proof", { phase, sameHead, equal, here });
    if (!sameHead || !equal || project(b).version !== here.version) return false;
    if (!process.env.MODE.endsWith("-tail")) return true;
    const unchanged = await verifyTail(owner, threadId, known, probes);
    return unchanged && project(b).version === here.version;
}

function fingerprint(method, result) {
    if (method === "thread/read") {
        const t = result.thread;
        return JSON.stringify([
            t.id,
            t.sessionId,
            t.path,
            t.source,
            t.forkedFromId,
            t.updatedAt,
            t.status,
        ]);
    }
    const turn = result.data[0];
    if (!turn) return;
    const input = turn.items
        .filter((i) => i.type === "userMessage")
        .map((i) => i.id)
        .sort();
    return JSON.stringify([turn.id, turn.status, input]);
}
export function recordRead(known, method, params, result) {
    if (method === "fs/readFile") known.set(params.path, result.dataBase64);
    if (method === "thread/read" || method === "thread/turns/list")
        known.set(`${method}/${params.threadId}`, fingerprint(method, result));
}
async function verifyTail(owner, threadId, known, probes) {
    const check = async (method, params) => {
        const before = known.get(`${method}/${threadId}`);
        probes.push({ method, ms: ms() });
        const result = await owner.rpc(method, { threadId, ...params });
        return !!before && before === fingerprint(method, result);
    };
    const summary = await check("thread/read", { includeTurns: false });
    const latest = await check("thread/turns/list", {
        limit: 1,
        sortDirection: "desc",
        itemsView: "summary",
    });
    log("tail-check", { summary, latest });
    return summary && latest;
}
