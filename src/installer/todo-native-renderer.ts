import * as path from "node:path";
import { type EntryTransform, readEntry, sha256File, withArchive } from "./asar.js";

const overlayName = "codex-enhancer-todo";
export const splitTodoRenderers = {
    101703: {
        bootEntry: "webview/assets/348410.e9ea667b94.js",
        sha256: "8994987ceddd50e925a757140f62a70145b82402c1b70eaf9c5fc05071443ec0",
        initialize: "l.protocol.handle(u,async t=>{let i=",
        route: 'if(O(i))return E(t,i);let s="-"===o.host',
        assetPath: "i",
    },
    41126: {
        bootEntry: "webview/assets/348410.72fffc68ce.js",
        sha256: "4e983586e60d46537a84c049ce4a5253c40a9bc78bfb593ace407a34acf18829",
        initialize: "let a=(0,r.dirname)(e),i=l.app.isPackaged",
        route: 'if(O(a))return E(t,a);let s="-"===o.host',
        assetPath: "a",
        registration: [
            'i&&"function"==typeof s.handleWithAssets&&(0,c.lstatSync)(a,{throwIfNoEntry:!1})?.isFile()?s.handleWithAssets("app",{origin:h,archivePath:a,directory:"webview/assets",pathPrefix:"/assets/",contentTypes:f},o):l.protocol.handle("app",o)',
            's.handle("app",o)',
        ],
    },
} as const;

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
    build: keyof typeof splitTodoRenderers,
    transforms: readonly EntryTransform[],
    expectedRenderer: string = splitTodoRenderers[build].sha256,
) {
    const renderer = path.join(path.dirname(appArchive), "webview.asar");
    const config = splitTodoRenderers[build];
    if (sha256File(renderer) !== expectedRenderer)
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
        `if("-"===o.host){const todoAsset=todoAssets.get((0,r.relative)(e,${config.assetPath}));` +
        `if(todoAsset)${config.assetPath}=(0,r.join)(todoAppPath,${JSON.stringify(overlayName)},todoAsset)}`;
    return {
        directory: { name: overlayName, files },
        patchStartup(current: Buffer) {
            return Buffer.from(
                patchAnchors(
                    current.toString("utf8"),
                    [config.initialize, initialize + config.initialize],
                    [config.route, route + config.route],
                    ...("registration" in config ? [config.registration] : []),
                ),
            );
        },
    };
}
