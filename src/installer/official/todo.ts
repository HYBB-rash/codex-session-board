import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { readEntry, sha256File, withArchive } from "../asar.js";
import { macTodoBootEntry, macTodoEntries } from "../todo-native.js";
import { todoNativeBootSource } from "../todo-native-bridge.js";
import { patchAnchors } from "../todo-native-renderer.js";
import { type CdpConnection, evaluate } from "./attach.js";
import { pollOfficial } from "./launch.js";

const macRendererHash = "5609ffc31be92c3fea3193bec625386595bdb74b84c48916c096d6ebe191c578";

function modules(source: string): Record<string, () => unknown> {
    const body = /export const __webpack_modules__=([\s\S]+);\n\/\/# sourceMappingURL=/.exec(
        source,
    )?.[1];
    if (!body) throw new Error("TODO renderer module table changed");
    return runInNewContext(`(${body})`, undefined, { timeout: 1000 }) as ReturnType<typeof modules>;
}

export function todoModulePatches(entries: Iterable<readonly [string, string]>) {
    const patches = new Map<string, Map<string, string>>();
    for (const [source, updated] of entries) {
        const original = modules(source);
        for (const [id, factory] of Object.entries(modules(updated))) {
            const before = original[id]?.toString();
            const after = factory.toString();
            if (!before || before === after) continue;
            const variants = patches.get(id) ?? new Map<string, string>();
            if (variants.has(before) && variants.get(before) !== after)
                throw new Error(`Conflicting TODO renderer patches for module ${id}`);
            variants.set(before, after);
            patches.set(id, variants);
        }
    }
    return patches;
}

export function todoBootstrapCondition(
    patches: ReturnType<typeof todoModulePatches>,
    receipt: string,
): string {
    const factories = [...patches].map(([id, variants]) => {
        const matches = [...variants].map(
            ([before, after]) => `[${JSON.stringify(before)}, Object.values({${after}})[0]]`,
        );
        return `[${JSON.stringify(id)}, new Map([${matches.join(",")}])]`;
    });
    return `(() => {
        const patches = new Map([${factories.join(",")}]);
        const installed = new Set();
        p.m = l = new Proxy(l, {
            set(target, key, factory) {
                const variants = patches.get(key);
                if (!variants) return Reflect.set(target, key, factory);
                const patched = variants.get(Function.prototype.toString.call(factory));
                const written = Reflect.set(target, key, patched ?? factory);
                if (written && patched && !installed.has(key)) {
                    installed.add(key);
                    if (installed.size === patches.size) {
                        ${todoNativeBootSource()}
                        window.__officialTodoReceipt = ${JSON.stringify(receipt)};
                    }
                }
                return written;
            }
        });
        return false;
    })()`;
}

export function prepareOfficialTodo(appDir: string) {
    const file = join(appDir, "Contents", "Resources", "webview.asar");
    if (!existsSync(file) || sha256File(file) !== macRendererHash) return;
    return withArchive(file, (archive) => {
        const source = readEntry(archive, macTodoBootEntry).toString();
        const anchor = "p.C(I);";
        patchAnchors(source, [anchor, anchor]);
        const lines = source.slice(0, source.indexOf(anchor)).split("\n");
        const patches = todoModulePatches(
            macTodoEntries().map(([entry, patch]) => {
                const bytes = readEntry(archive, entry);
                return [bytes.toString(), patch(bytes).toString()];
            }),
        );
        if (patches.size !== 5) throw new Error("TODO renderer patch set is incomplete");
        return {
            url: `app://-/${macTodoBootEntry.slice("webview/".length)}`,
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

export async function installOfficialTodo(
    connection: CdpConnection,
    plan: NonNullable<ReturnType<typeof prepareOfficialTodo>>,
) {
    const current = "window.__officialTodoReceipt";
    if (await evaluate<string | undefined>(connection, current)) return;
    const receipt = randomUUID();
    const { patches, ...location } = plan;
    await checked(connection, "Debugger.enable");
    try {
        await checked(connection, "Debugger.setBreakpointByUrl", {
            ...location,
            condition: todoBootstrapCondition(patches, receipt),
        });
        await checked(connection, "Page.reload");
        const installed = await pollOfficial(15000, async () => {
            const result = await evaluate(connection, current, 2000).catch(() => undefined);
            return result === receipt ? true : undefined;
        });
        if (!installed) throw new Error("官方窗口没有加载 TODO 编辑器");
    } finally {
        await checked(connection, "Debugger.disable");
    }
}
