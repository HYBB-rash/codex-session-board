import { object } from "../../object.js";
import type { CloudDraftTarget } from "./cloud-composer.js";
import { type DesktopModules, mappedExports } from "./native-modules.js";
import type { DesktopScope } from "./world.js";

type Selection = { slug: string; versionId?: string; thinkingEffort?: string | null };
export type DraftModel = { freshChatModel?: Selection; preferWorkMode?: true };
type ModelsQuery = {
    isSuccess: boolean;
    isPlaceholderData: boolean;
    isError: boolean;
    data?: unknown;
};
type Atom = { readonly value: unknown };

const unavailable = "无法核对当前 Chat 模型，请在官方新建页面选择模型或稍后重试";

function modelModules(modules: DesktopModules) {
    const read = (id: string, markers: string[], fields: Record<string, string>) => {
        const mapped = mappedExports(modules, id, markers, fields, true);
        if (!mapped) throw new Error(unavailable);
        return mapped;
    };
    const { models } = read("lTvi", ['"chatgpt-models"', '"merged"', '"/models"', "K:"], {
        models: "K",
    });
    const { preferred } = read("p4N2", ["migrationOwner", "prefill", "picker", "n:()=>"], {
        preferred: "n",
    });
    const { plan } = read(
        "SPnB",
        ["chatGptAuthenticatedUserId$", "hasChatGptToken", "planType", "e:()=>"],
        { plan: "e" },
    );
    const { access } = read("ChYf", ["isCapable", "isError", "isLoading", "G:()=>"], {
        access: "G",
    });
    const { limits } = read("Woj8", ["model_limits", "resets_after", "$:()=>"], { limits: "$" });
    const { defaultModel, canSelect, currentModel, policy } = read(
        "uIWx",
        [
            "workspaceModelPolicy",
            "defaultModelSlug",
            "isWorkModeModel",
            "E:()=>",
            "v:",
            "p:function",
            "k:function",
        ],
        { defaultModel: "E", canSelect: "v", currentModel: "k", policy: "p" },
    );
    if (
        typeof defaultModel !== "function" ||
        typeof canSelect !== "function" ||
        typeof currentModel !== "function" ||
        typeof policy !== "function"
    )
        throw new Error(unavailable);
    return {
        models: models as Atom,
        preferred: preferred as Atom,
        plan: plan as Atom,
        limits: limits as Atom,
        access,
        defaultModel,
        canSelect,
        currentModel,
        policy,
    };
}

async function readyModels(scope: DesktopScope, atom: Atom, signal: AbortSignal) {
    const read = (reader: Pick<DesktopScope, "get">) => reader.get(atom) as ModelsQuery;
    const ready = (q: ModelsQuery) => q.isSuccess && !q.isPlaceholderData && !!q.data;
    if (!ready(read(scope)) && scope.watch && !signal.aborted) {
        let detach: (() => void) | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let cancel: () => void = () => {};
        try {
            await new Promise<void>((resolve) => {
                cancel = resolve;
                timer = setTimeout(resolve, 5000);
                signal.addEventListener("abort", cancel, { once: true });
                detach = scope.watch?.((reader) => {
                    const q = read(reader);
                    if (ready(q) || q.isError) resolve();
                });
            });
        } finally {
            clearTimeout(timer);
            signal.removeEventListener("abort", cancel);
            detach?.();
        }
    }
    const query = read(scope);
    if (signal.aborted || !ready(query)) throw new Error(unavailable);
    return query.data;
}

function canUseChat(scope: DesktopScope, access: unknown) {
    const state = object<"isCapable" | "isLoading" | "isError">(
        scope.get(access as Atom, { name: "chatgpt" }),
    );
    return state?.isCapable === true && state.isLoading === false && state.isError === false;
}

function nativeChatDefault(
    scope: DesktopScope,
    api: ReturnType<typeof modelModules>,
    models: unknown,
): DraftModel {
    const catalog = object<"workspaceModelPolicy" | "modelConfigBySlug">(models);
    const configs = object(catalog?.modelConfigBySlug);
    const plan = scope.get(api.plan);
    const preferred = api.policy(models, scope.get(api.preferred));
    const current = api.currentModel(models, preferred, plan);
    if (
        preferred != null &&
        typeof current?.slug === "string" &&
        object<"isWorkModeModel">(configs?.[current.slug])?.isWorkModeModel === false
    )
        return {};
    if (
        object<"newThreadPrecedence">(catalog?.workspaceModelPolicy)?.newThreadPrecedence ===
        "prefer_policy"
    )
        throw new Error(unavailable);
    const choice: Selection = api.defaultModel(models);
    const config = object<"isWorkModeModel" | "tags">(configs?.[choice?.slug]);
    const limits = scope.get(api.limits);
    if (
        !choice ||
        typeof choice.slug !== "string" ||
        !choice.slug ||
        config?.isWorkModeModel !== false ||
        (Array.isArray(config.tags) && config.tags.includes("hidden")) ||
        !Array.isArray(limits) ||
        limits.some((item) => item?.model_slug === choice.slug) ||
        api.canSelect(models, choice, plan) !== true
    )
        throw new Error(unavailable);
    return { freshChatModel: choice };
}

export async function cloudDraftModel(
    modules: DesktopModules,
    scope: DesktopScope,
    mode: CloudDraftTarget["mode"],
    signal: AbortSignal,
): Promise<DraftModel> {
    const factory = [
        "freshChatModel",
        "preferWorkMode",
        "codexAppMode",
        "onFreshChatDraftCreated",
        '"iLYI"',
    ];
    const { start } =
        mappedExports(modules, "Q8aV", factory, { start: "startNewConversation" }, true) ?? {};
    if (typeof start !== "function") return {};
    const { merged } =
        mappedExports(
            modules,
            "kYSX",
            ["merged_picker", "isCapable", "s:"],
            { merged: "s" },
            true,
        ) ?? {};
    if (!merged || scope.get(merged as Atom) !== true) return {};
    const { workOnly, workAccess } =
        mappedExports(
            modules,
            "OFP1",
            ["Unrestricted", "work_mode", "A:()=>", "l:()=>"],
            { workOnly: "A", workAccess: "l" },
            true,
        ) ?? {};
    if (!workOnly || !workAccess) throw new Error(unavailable);
    if (mode === "work")
        return object<"status">(scope.get(workAccess as Atom))?.status === "allowed"
            ? { preferWorkMode: true }
            : {};
    const api = modelModules(modules);
    if (scope.get(workOnly as Atom) !== false || !canUseChat(scope, api.access))
        throw new Error(unavailable);
    const models = await readyModels(scope, api.models, signal);
    if (
        scope.get(workOnly as Atom) !== false ||
        !canUseChat(scope, api.access) ||
        scope.get(merged as Atom) !== true
    )
        throw new Error(unavailable);
    return nativeChatDefault(scope, api, models);
}
