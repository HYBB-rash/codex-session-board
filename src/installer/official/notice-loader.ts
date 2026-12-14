import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { readEntry, sha256File, withArchive } from "../asar.js";
import { type CdpConnection, evaluate } from "./attach.js";
import { pollOfficial } from "./launch.js";
import { macNoticeRenderers, patchAnchors } from "./session-notices.js";

const anchor = "u.C(O);";
const receiptField = "window.__officialSessionNotices";

function modules(source: string): Record<string, () => unknown> {
    const body = /export const __webpack_modules__=([\s\S]+);\n\/\/# sourceMappingURL=/.exec(
        source,
    )?.[1];
    if (!body) throw new Error("Session notice renderer module table changed");
    return runInNewContext(`(${body})`, undefined, { timeout: 1000 }) as ReturnType<typeof modules>;
}

function addNoticeChunk(
    patches: Map<string, Map<string, string>>,
    source: string,
    updated: string,
) {
    const original = modules(source);
    let changed = false;
    for (const [id, factory] of Object.entries(modules(updated))) {
        const before = original[id]?.toString();
        const after = factory.toString();
        if (!before) throw new Error("Invalid session notice factory");
        if (before === after) continue;
        const variants = patches.get(id) ?? new Map<string, string>();
        if (variants.has(before) && variants.get(before) !== after)
            throw new Error("Conflicting session notice factories");
        variants.set(before, after);
        patches.set(id, variants);
        changed = true;
    }
    if (!changed) throw new Error("Unexpected unchanged session notice factory");
}

export function noticeFactories(entries: readonly (readonly [string, string])[]) {
    const patches = new Map<string, Map<string, string>>();
    for (const [source, updated] of entries) {
        addNoticeChunk(patches, source, updated);
    }
    if (!patches.size || patches.size !== entries.length)
        throw new Error("Invalid session notice module count");
    return patches;
}

export function noticeCondition(patches: ReturnType<typeof noticeFactories>, receipt: string) {
    const factories = [...patches].map(([id, variants]) => {
        const matches = [...variants].map(
            ([before, after]) => `[${JSON.stringify(before)}, Object.values({${after}})[0]]`,
        );
        return `[${JSON.stringify(id)}, new Map([${matches.join(",")}])]`;
    });
    return `(() => {
        const patches = new Map([${factories.join(",")}]);
        u.m = i = new Proxy(i, {
            set(target, key, factory) {
                const variants = patches.get(key);
                if (!variants || typeof factory !== "function") return Reflect.set(target, key, factory);
                const patched = variants.get(Function.prototype.toString.call(factory));
                return Reflect.set(target, key, patched ?? factory);
            }
        });
        ${receiptField} = ${JSON.stringify(receipt)};
        return false;
    })()`;
}

export function prepareSessionNotices(appDir: string) {
    const file = join(appDir, "Contents", "Resources", "webview.asar");
    if (!existsSync(file)) return;
    const digest = sha256File(file);
    const renderer = macNoticeRenderers.find((row) => row.rendererHash === digest);
    if (!renderer) return;
    const { rendererHash, bootEntry, entries } = renderer;
    return withArchive(file, (archive) => {
        const source = readEntry(archive, bootEntry).toString();
        patchAnchors(source, [anchor, anchor]);
        const lines = source.slice(0, source.indexOf(anchor)).split("\n");
        const patches = noticeFactories(
            entries.map(([entry, patch]) => {
                const bytes = readEntry(archive, entry);
                return [bytes.toString(), patch(bytes).toString()];
            }),
        );
        return {
            rendererHash,
            url: `app://-/${bootEntry.slice("webview/".length)}`,
            lineNumber: lines.length - 1,
            columnNumber: lines.at(-1)?.length ?? 0,
            patches,
        };
    });
}

async function checked(connection: CdpConnection, method: string, params?: object) {
    const { error } = await connection.call(method, params);
    if (error) throw new Error(error.message ?? method);
}

export async function installSessionNotices(
    connection: CdpConnection,
    { rendererHash, patches, ...location }: NonNullable<ReturnType<typeof prepareSessionNotices>>,
) {
    const prefix = `${rendererHash}:`;
    if ((await evaluate<string | undefined>(connection, receiptField))?.startsWith(prefix)) return;
    const editing = await evaluate<boolean>(
        connection,
        `Array.from(document.querySelectorAll('textarea,input[type=text],input[type=file],[contenteditable=true]')).some(node =>
        node.files?.length || (node.isContentEditable ? node.textContent : node.value)?.trim())`,
    );
    if (editing) return;
    const receipt = prefix + randomUUID();
    await checked(connection, "Debugger.enable");
    try {
        await checked(connection, "Debugger.setBreakpointByUrl", {
            ...location,
            condition: noticeCondition(patches, receipt),
        });
        await checked(connection, "Page.reload");
        const installed = await pollOfficial(15000, async () => {
            const result = await evaluate(connection, receiptField, 2000).catch(() => undefined);
            return result === receipt ? true : undefined;
        });
        if (!installed) throw new Error("官方窗口没有加载会话提示");
    } finally {
        await checked(connection, "Debugger.disable");
    }
}
