import { isRecord } from "../../object.js";
import { whileActive } from "../../runtime/requests.js";
import type { BoardService } from "../service.js";
import { type GenerationAccess, generationAccess } from "./generation-access.js";
import { isRemoteControl } from "./identity.js";
import { type Dialogue, suggestedTitle, suggestionPrompt } from "./title-generation.js";

export type TitleTarget = Awaited<ReturnType<BoardService["titleTarget"]>>;

export async function codexAccess(target: TitleTarget, signal: AbortSignal) {
    const { accountScope, hostId } = target.check();
    const access = await generationAccess(accountScope, signal, hostId);
    if (!target.client || access.clientId !== target.client)
        throw new Error("会话的原生连接已变更");
    return {
        ...access,
        check() {
            access.check();
            target.check();
        },
    };
}

function recentMessages(turns: unknown) {
    const messages: Dialogue[] = [];
    if (Array.isArray(turns))
        for (const row of turns.slice(-6)) {
            if (!isRecord(row)) continue;
            const { userMessage, assistantMessage } = row;
            if (typeof userMessage === "string" && userMessage.trim())
                messages.push({ role: "user", text: userMessage.trim() });
            if (typeof assistantMessage === "string" && assistantMessage.trim())
                messages.push({ role: "assistant", text: assistantMessage.trim() });
        }
    return messages;
}

export async function codexContext(access: GenerationAccess, id: string) {
    access.check();
    const history = await whileActive(access.signal, () =>
        access.manager.getRecentTurnMessageContext(id, { userRequestOnly: true }),
    );
    access.check();
    if (!isRecord(history)) throw new Error("无法读取最近对话");
    const { turns, modelProvider, serviceName, cwd } = history;
    return {
        messages: recentMessages(turns),
        modelProvider: typeof modelProvider === "string" ? modelProvider : null,
        serviceName: typeof serviceName === "string" ? serviceName : undefined,
        cwd: typeof cwd === "string" ? cwd : null,
    };
}

interface Context {
    messages: Dialogue[];
    cwd?: string | null;
    modelProvider?: string | null;
    serviceName?: string | undefined;
}

export async function suggestCardTitle(
    access: GenerationAccess,
    previous: string,
    context: Context,
) {
    const messages = context.messages
        .slice(-12)
        .map(({ role, text }) => ({ role, text: text.slice(0, 1000) }));
    if (!messages.some((m) => m.role === "user" && m.text.trim())) return null;
    access.check();
    const result = await whileActive(access.signal, () =>
        access.services.threadMetadataGeneration.generateTitle({
            hostId: access.host,
            cwd: context.cwd ?? null,
            modelProvider: context.modelProvider ?? null,
            serviceName: context.serviceName,
            readOnlyAppToolAllowlist: [],
            prompt: suggestionPrompt(previous, messages),
        }),
    );
    access.check();
    return suggestedTitle(result?.title);
}

async function confirmedName(access: GenerationAccess, id: string) {
    access.check();
    const result = await whileActive(access.signal, () =>
        access.manager.sendRequest(
            "thread/read",
            { threadId: id, includeTurns: false },
            { timeoutMs: 5000 },
        ),
    );
    access.check();
    if (isRecord(result)) {
        const { thread } = result;
        if (isRecord(thread)) {
            const { id: actual, name } = thread;
            if (actual === id && typeof name === "string") return name;
        }
    }
    throw new Error("未能核对原生会话标题");
}

export async function saveCardTitle(
    access: GenerationAccess,
    target: TitleTarget,
    previous: string,
    desired: string,
) {
    const { threadId: id, hostId, title, titleFromPreview } = target.check();
    if (!desired.trim() || desired.length > 60 || /[\r\n]/.test(desired))
        throw new Error("请输入 60 字以内的单行标题");
    if (
        hostId !== access.host ||
        isRemoteControl(hostId) ||
        titleFromPreview ||
        title !== previous ||
        access.clientId !== target.client
    )
        throw new Error("原标题或主机已变化，请重新核对");
    try {
        if ((await confirmedName(access, id)) !== previous)
            throw new Error("原标题已变化，请重新核对");
        access.check();
        const result = await whileActive(access.signal, () =>
            access.manager.setThreadTitleWithResult(id, desired, {
                source: "manual",
                requireAcknowledgement: true,
                expectedServerTitles: [previous],
            }),
        );
        if (result !== "applied") throw new Error("会话标题已变化，未执行改名");
        if ((await confirmedName(access, id)) !== desired)
            throw new Error("保存后的标题与预期不符，请重新核对");
    } finally {
        target.refresh();
    }
}
