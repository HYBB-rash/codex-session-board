import { isRecord } from "../../object.js";
import { whileActive } from "../../runtime/requests.js";
import type { BoardService } from "../service.js";
import type { Turn } from "./connection.js";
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

function lastReply(turn: Turn) {
    if (turn.status !== "completed" || turn.error) return;
    const last = turn.items.findLast(
        (item) => item.type === "agentMessage" || item.type === "userMessage",
    );
    if (
        last?.type === "agentMessage" &&
        (last.phase == null || last.phase === "final_answer") &&
        last.text?.trim()
    )
        return last.text.trim().slice(0, 2500);
    return;
}

export function recentMessages(turns: Turn[]) {
    const messages: Dialogue[] = [];
    for (const turn of turns.slice(0, 6).reverse()) {
        if (!Array.isArray(turn.items)) continue;
        for (const item of turn.items) {
            if (item.type !== "userMessage") continue;
            const text = item.content
                ?.filter((part) => part.type === "text")
                .map((part) => part.text)
                .join("\n")
                .trim();
            if (text) messages.push({ role: "user", text: text.slice(0, 2500) });
        }
        const text = lastReply(turn);
        if (text) messages.push({ role: "assistant", text });
    }
    return messages;
}

export async function codexContext(access: GenerationAccess, target: TitleTarget) {
    access.check();
    const turns = await whileActive(access.signal, target.recent);
    access.check();
    const history = await whileActive(access.signal, () =>
        access.manager.getRecentTurnMessageContext(target.card.threadId, { userRequestOnly: true }),
    );
    access.check();
    const { modelProvider, serviceName, cwd } = isRecord(history) ? history : {};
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
