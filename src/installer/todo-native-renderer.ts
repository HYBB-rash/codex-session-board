import * as path from "node:path";
import { type EntryTransform, readEntry, sha256File, withArchive } from "./asar.js";

const overlayName = "codex-enhancer-todo";
const rendererHash = "8994987ceddd50e925a757140f62a70145b82402c1b70eaf9c5fc05071443ec0";
const registerProtocol = "l.protocol.handle(u,async t=>{let i=";
const readAsset = 'if(O(i))return E(t,i);let s="-"===o.host';

export function patchAnchors(source: string, ...replacements: (readonly [string, string])[]) {
    for (const [anchor, replacement] of replacements) {
        const offset = source.indexOf(anchor);
        if (offset === -1 || offset !== source.lastIndexOf(anchor))
            throw new Error(`TODO native anchor changed: ${anchor}`);
        source = source.slice(0, offset) + replacement + source.slice(offset + anchor.length);
    }
    return source;
}

export function prepareSplitTodoRenderer(
    appArchive: string,
    transforms: readonly EntryTransform[],
) {
    const renderer = path.join(path.dirname(appArchive), "webview.asar");
    if (sha256File(renderer) !== rendererHash)
        throw new Error("Codex webview.asar 与原生 TODO 补丁支持的构建不同");
    const files = new Map<string, Buffer>();
    const assets = new Map<string, string>();
    withArchive(renderer, (archive) => {
        for (const [entry, patch] of transforms) {
            const name = path.posix.basename(entry);
            if (files.has(name)) throw new Error(`TODO renderer asset name is ambiguous: ${name}`);
            files.set(name, patch(readEntry(archive, entry)));
            assets.set(entry.slice("webview/".length), name);
        }
    });
    const initialize = `const todoAppPath=l.app.getAppPath(),todoAssets=new Map(${JSON.stringify([...assets])});`;
    const route =
        'if("-"===o.host){const todoAsset=todoAssets.get((0,r.relative)(e,i));' +
        `if(todoAsset)i=(0,r.join)(todoAppPath,${JSON.stringify(overlayName)},todoAsset)}`;
    return {
        directory: { name: overlayName, files },
        patchStartup(current: Buffer) {
            return Buffer.from(
                patchAnchors(
                    current.toString("utf8"),
                    [registerProtocol, initialize + registerProtocol],
                    [readAsset, route + readAsset],
                ),
            );
        },
    };
}
