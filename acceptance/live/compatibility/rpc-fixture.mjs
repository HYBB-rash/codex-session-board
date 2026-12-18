import { rpcContract } from "../../../scripts/compatibility/rpc-contract.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";
export function cached() {
    const shapes = {
        iDH4: { l: 0 },
        l00C: { M: "object", V: "object" },
        Dgwo: { V: 2 },
        PhR6: { D: "object" },
        Biv6: { s: "getter", hO: "getter" },
        bFv1: { P: "object" },
    };
    const samples = Object.entries(shapes).map(([id, shape]) => ({
        id,
        source: `source-${id}`,
        shape,
    }));
    const records = samples.map(({ id, source, shape }) => ({
        archive: "webview.asar",
        id,
        exports: Object.keys(shape),
        entry: "chunk.js",
        unresolved: [],
        sha256: sha256(source),
    }));
    return { samples, records, contract: rpcContract({ records }) };
}
