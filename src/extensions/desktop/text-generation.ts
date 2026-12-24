import { isRecord } from "../../object.js";
import { whileActive } from "../../runtime/requests.js";
import type { GenerationAccess } from "./generation-access.js";

export interface ModelOption {
    id: string;
    name: string;
}

function modelOption(row: unknown) {
    if (!isRecord(row)) return;
    const { model, hidden, displayName } = row;
    if (hidden === true || typeof model !== "string" || !model.trim()) return;
    return { id: model, name: (typeof displayName === "string" && displayName.trim()) || model };
}

export async function availableModels({ manager, signal, check }: GenerationAccess) {
    const models = new Map<string, ModelOption>(),
        seen = new Set<string>();
    let cursor: string | null = null;
    do {
        check();
        const page: unknown = await whileActive(signal, () =>
            manager.sendRequest("model/list", { cursor, limit: 100 }, { timeoutMs: 5000 }),
        );
        check();
        if (!isRecord(page)) throw new Error("模型列表不可用");
        const { data, nextCursor: next } = page;
        if (!Array.isArray(data)) throw new Error("模型列表不可用");
        for (const row of data) {
            const option = modelOption(row);
            if (option) models.set(option.id, option);
        }
        if (next == null) break;
        if (typeof next !== "string" || !next || seen.has(next) || seen.size >= 20)
            throw new Error("模型列表分页异常");
        seen.add(next);
        cursor = next;
    } while (cursor);
    return [...models.values()];
}

export async function generateCleanup(
    access: GenerationAccess,
    model: string | null,
    instructions: string,
    input: string,
) {
    const { services, check, signal, host } = access;
    if (host !== "local" || !services.textGeneration) return null;
    if (model !== null && !(await availableModels(access)).some((item) => item.id === model))
        return null;
    check();
    const task = services.textGeneration.generate({
        hostId: "local",
        cwd: null,
        model,
        instructions,
        input,
        threadSource: "dictation_cleanup",
    });
    try {
        const result = await whileActive(signal, () => task.wait());
        check();
        return typeof result === "string" ? result : null;
    } finally {
        task[Symbol.dispose]?.();
    }
}
