import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { hostCheckIssue } from "../i18n/command/hostCheck.js";

function hasRetiredPreference(key: string, value: unknown) {
    return (
        (key === "columnSorts" || key === "recentReplyColumns") &&
        value !== null &&
        typeof value === "object" &&
        Object.hasOwn(value, "todo")
    );
}

function containsLegacyLinks(file: string) {
    let retained = false;
    JSON.parse(readFileSync(file, "utf8"), (key, value: unknown) => {
        if (key === "pendingThread" || key === "hiddenThreads" || hasRetiredPreference(key, value))
            retained = true;
        return value;
    });
    return retained;
}

export function assertRemovalSafe(directory: string) {
    const root = lstatSync(directory, { throwIfNoEntry: false });
    if (!root) return;
    if (!root.isDirectory()) throw hostCheckIssue("cleanup");
    for (const item of readdirSync(directory, { withFileTypes: true })) {
        const { name } = item;
        if (
            /^enhancer-(?:todos|tasks|priorities)-v[12]-/.test(name) ||
            name === "worktrees" ||
            name === "todo-cache.json" ||
            name === "migration-v1.json" ||
            (name === "manifest.json" && basename(directory) === "contents") ||
            /^failed-[0-9a-f-]{36}\.json$/.test(name)
        )
            throw hostCheckIssue("protected");
        const file = join(directory, name);
        if (item.isDirectory()) assertRemovalSafe(file);
        if (
            item.isFile() &&
            ["ledger.json", "task-cache.json"].includes(name) &&
            containsLegacyLinks(file)
        )
            throw hostCheckIssue("preferences");
    }
}
