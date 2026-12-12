import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { type Archive, type EntryTransform, readEntry, sha256File, withArchive } from "../asar.js";
import {
    linuxTodoEntries261201,
    macTodoEntries,
    macTodoEntries261201,
    rpmTodoRenderer,
} from "../todo-native.js";
import { todoNativeBootSource } from "../todo-native-bridge.js";
import { patchAnchors, splitTodoRenderers } from "../todo-native-renderer.js";
import { type CdpConnection, evaluate } from "./attach.js";
import { pollOfficial } from "./launch.js";
import { macSessionNoticeEntries } from "./session-notices.js";

interface TodoRenderer {
    bootEntry: string;
    firstChunkRegistration: string;
    moduleTable: readonly [loader: "p" | "u", factories: "i" | "l"];
    entries: typeof macTodoEntries;
    sessionNotices?: readonly EntryTransform[];
}

const macRenderers: Readonly<Record<string, TodoRenderer>> = {
    "5609ffc31be92c3fea3193bec625386595bdb74b84c48916c096d6ebe191c578": {
        bootEntry: "webview/assets/348410.edd33fd3e8.js",
        firstChunkRegistration: "p.C(I);",
        moduleTable: ["p", "l"],
        entries: macTodoEntries,
    },
    b6a93f6112445258f41c4b1b629bf8af689b76f89d9541e104f5060d70c8a2a1: {
        bootEntry: "webview/assets/348410.747e20d74f.js",
        firstChunkRegistration: "u.C(O);",
        moduleTable: ["u", "i"],
        entries: macTodoEntries261201,
        sessionNotices: macSessionNoticeEntries,
    },
};

const linuxRendererSpec = splitTodoRenderers[41126];
const linuxRenderer: TodoRenderer = {
    bootEntry: linuxRendererSpec.bootEntry,
    firstChunkRegistration: "u.C(O);",
    moduleTable: ["u", "i"],
    entries: linuxTodoEntries261201,
};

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

function readModulePatches(archive: Archive, transforms: readonly EntryTransform[]) {
    return todoModulePatches(
        transforms.map(([entry, patch]) => {
            const bytes = readEntry(archive, entry);
            return [bytes.toString(), patch(bytes).toString()];
        }),
    );
}

export function todoBootstrapCondition(
    patches: ReturnType<typeof todoModulePatches>,
    receipt: string,
    [loader, table]: TodoRenderer["moduleTable"],
    lazy = false,
    rendererSha256: string | null = null,
    sessionNotices: ReturnType<typeof todoModulePatches> = new Map(),
): string {
    const factories = [...patches, ...sessionNotices].map(([id, variants]) => {
        const matches = [...variants].map(
            ([before, after]) => `[${JSON.stringify(before)}, Object.values({${after}})[0]]`,
        );
        return `[${JSON.stringify(id)}, new Map([${matches.join(",")}])]`;
    });
    const boot = `${todoNativeBootSource(rendererSha256, lazy, lazy)}
        window.__officialTodoReceipt = ${JSON.stringify(receipt)};`;
    return `(() => {
        const patches = new Map([${factories.join(",")}]);
        let validBindings = true;
        const required = new Set(${JSON.stringify([...patches.keys()])});
        ${loader}.m = ${table} = new Proxy(${table}, {
            set(target, key, factory) {
                const variants = patches.get(key);
                if (!variants) return Reflect.set(target, key, factory);
                const patched = variants.get(Function.prototype.toString.call(factory));
                const written = Reflect.set(target, key, patched ?? factory);
                ${
                    lazy
                        ? "if ((!written || !patched) && required.has(key)) validBindings = false;"
                        : `if (written && patched && required.delete(key) && !required.size) { ${boot} }`
                }
                return written;
            }
        });
        ${lazy ? boot : ""}
        return false;
    })()`;
}

function requireRpmBindings(patches: ReturnType<typeof todoModulePatches>) {
    const variants = { A4AC: 1, Q8aV: 1, nn0H: 1, V7vi: 7, Yq5H: 5, iS3i: 7 };
    for (const [id, count] of Object.entries(variants))
        if (patches.get(id)?.size !== count) throw new Error(`Incomplete TODO binding: ${id}`);
}

export function prepareOfficialTodo(appDir: string) {
    const linux = process.platform === "linux";
    const file = linux
        ? join(appDir, "resources", "webview.asar")
        : join(appDir, "Contents", "Resources", "webview.asar");
    if (!existsSync(file)) return;
    const hash = sha256File(file);
    const rpm = linux && rpmTodoRenderer(hash);
    const renderer = rpm
        ? { ...linuxRenderer, ...rpm }
        : linux
          ? hash === linuxRendererSpec.sha256
              ? linuxRenderer
              : undefined
          : macRenderers[hash];
    if (!renderer) return;
    return withArchive(file, (archive) => {
        const {
            bootEntry,
            entries,
            sessionNotices = [],
            firstChunkRegistration: anchor,
            moduleTable,
        } = renderer;
        const source = readEntry(archive, bootEntry).toString();
        patchAnchors(source, [anchor, anchor]);
        const lines = source.slice(0, source.indexOf(anchor)).split("\n");
        const patches = readModulePatches(archive, entries());
        if (patches.size !== (linux ? 6 : 5))
            throw new Error("TODO renderer patch set is incomplete");
        if (rpm) requireRpmBindings(patches);
        const noticePatches = readModulePatches(archive, sessionNotices);
        if (
            noticePatches.size !== sessionNotices.length ||
            [...noticePatches.keys()].some((id) => patches.has(id))
        )
            throw new Error("Session notice renderer patch set is invalid");
        return {
            url: `app://-/${bootEntry.slice("webview/".length)}`,
            lineNumber: lines.length - 1,
            columnNumber: lines.at(-1)?.length ?? 0,
            patches,
            noticePatches,
            moduleTable,
            rendererSha256: hash,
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
    const { patches, noticePatches, moduleTable, rendererSha256, ...location } = plan;
    const receiptPrefix = noticePatches.size ? "session-notices-v2:" : "";
    if ((await evaluate<string | undefined>(connection, current))?.startsWith(receiptPrefix))
        return;
    if (process.platform === "linux") {
        const ready = await pollOfficial(
            10000,
            async () =>
                (await evaluate(
                    connection,
                    'document.readyState === "complete" && location.protocol === "app:"',
                    1500,
                ).catch(() => false)) || undefined,
        );
        if (!ready) throw new Error("官方窗口尚未完成首次加载，已停用 TODO");
    }
    const receipt = receiptPrefix + randomUUID();
    await checked(connection, "Debugger.enable");
    try {
        await checked(connection, "Debugger.setBreakpointByUrl", {
            ...location,
            condition: todoBootstrapCondition(
                patches,
                receipt,
                moduleTable,
                process.platform === "linux",
                rendererSha256,
                noticePatches,
            ),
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
