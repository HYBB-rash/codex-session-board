import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { readEntry, sha256File, withArchive } from "../asar.js";
import { type CdpConnection, evaluate } from "./attach.js";
import { pollOfficial } from "./launch.js";
import { macSessionNoticeEntries, patchAnchors } from "./session-notices.js";

const rendererHash = "b6a93f6112445258f41c4b1b629bf8af689b76f89d9541e104f5060d70c8a2a1";
const bootEntry = "webview/assets/348410.747e20d74f.js";
const anchor = "u.C(O);";
const receiptField = "window.__officialSessionNotices";

function modules(source: string): Record<string, () => unknown> {
    const body = /export const __webpack_modules__=([\s\S]+);\n\/\/# sourceMappingURL=/.exec(
        source,
    )?.[1];
    if (!body) throw new Error("Session notice renderer module table changed");
    return runInNewContext(`(${body})`, undefined, { timeout: 1000 }) as ReturnType<typeof modules>;
}

export function noticeFactories(entries: readonly (readonly [string, string])[]) {
    const patches = new Map<string, readonly [string, string]>();
    for (const [source, updated] of entries) {
        const original = modules(source);
        const changed = Object.entries(modules(updated)).filter(
            ([id, factory]) => original[id]?.toString() !== factory.toString(),
        );
        const patch = changed[0];
        if (changed.length !== 1 || !patch)
            throw new Error("Unexpected number of session notice factories");
        const [id, factory] = patch;
        const before = original[id]?.toString();
        if (!before || patches.has(id)) throw new Error("Invalid session notice factory");
        patches.set(id, [before, factory.toString()]);
    }
    return patches;
}

export function noticeCondition(patches: ReturnType<typeof noticeFactories>, receipt: string) {
    const factories = [...patches].map(
        ([id, [before, after]]) =>
            `[${JSON.stringify(id)}, [${JSON.stringify(before)}, Object.values({${after}})[0]]]`,
    );
    return `(() => {
        const patches = new Map([${factories.join(",")}]);
        u.m = i = new Proxy(i, {
            set(target, key, factory) {
                const patch = patches.get(key);
                const matches = patch && typeof factory === "function" && Function.prototype.toString.call(factory) === patch[0];
                return Reflect.set(target, key, matches ? patch[1] : factory);
            }
        });
        ${receiptField} = ${JSON.stringify(receipt)};
        return false;
    })()`;
}

export function prepareSessionNotices(appDir: string) {
    const file = join(appDir, "Contents", "Resources", "webview.asar");
    if (!existsSync(file) || sha256File(file) !== rendererHash) return;
    return withArchive(file, (archive) => {
        const source = readEntry(archive, bootEntry).toString();
        patchAnchors(source, [anchor, anchor]);
        const lines = source.slice(0, source.indexOf(anchor)).split("\n");
        const patches = noticeFactories(
            macSessionNoticeEntries.map(([entry, patch]) => {
                const bytes = readEntry(archive, entry);
                return [bytes.toString(), patch(bytes).toString()];
            }),
        );
        return {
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
    { patches, ...location }: NonNullable<ReturnType<typeof prepareSessionNotices>>,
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
