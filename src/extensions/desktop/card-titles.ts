import { assistanceError } from "../../i18n/assistance.js";
import { isRecord } from "../../object.js";
import { whileActive } from "../../runtime/requests.js";
import { type RecentMessage, recentMessage } from "../recent-message.js";
import type { BoardService } from "../service.js";
import type { Turn } from "./connection.js";
import { type GenerationAccess, generationAccess } from "./generation-access.js";
import { isRemoteControl } from "./identity.js";
import { suggestedTitle, suggestionPrompt } from "./title-generation.js";

export type TitleTarget = Awaited<ReturnType<BoardService["titleTarget"]>>;

export async function codexAccess(target: TitleTarget, signal: AbortSignal) {
    const { accountScope, hostId } = target.check();
    const access = await generationAccess(accountScope, signal, hostId);
    if (!target.client || access.clientId !== target.client) throw assistanceError("nativeChanged");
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
        return last.text.trim();
    return;
}

export function recentMessages(turns: Turn[]) {
    const messages: RecentMessage[] = [];
    for (const turn of turns.slice(0, 6).reverse()) {
        if (!Array.isArray(turn.items)) continue;
        for (const item of turn.items) {
            if (item.type !== "userMessage") continue;
            const text = item.content
                ?.filter((part) => part.type === "text")
                .map((part) => part.text)
                .join("\n")
                .trim();
            if (text) messages.push(recentMessage("user", text));
        }
        const text = lastReply(turn);
        if (text) messages.push(recentMessage("assistant", text));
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
    messages: RecentMessage[];
    cwd?: string | null;
    modelProvider?: string | null;
    serviceName?: string | undefined;
}

export async function suggestCardTitle(
    access: GenerationAccess,
    previous: string,
    context: Context,
) {
    const messages = context.messages.slice(-12);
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
    throw assistanceError("verifyTitle");
}

export async function saveCardTitle(
    access: GenerationAccess,
    target: TitleTarget,
    previous: string,
    desired: string,
) {
    const { threadId: id, hostId, title, titleFromPreview } = target.check();
    if (!desired.trim() || desired.length > 60 || /[\r\n]/.test(desired))
        throw assistanceError("titleLength");
    if (
        hostId !== access.host ||
        isRemoteControl(hostId) ||
        titleFromPreview ||
        title !== previous ||
        access.clientId !== target.client
    )
        throw assistanceError("targetChanged");
    try {
        if ((await confirmedName(access, id)) !== previous) throw assistanceError("conflict");
        access.check();
        const result = await whileActive(access.signal, () =>
            access.manager.setThreadTitleWithResult(id, desired, {
                source: "manual",
                requireAcknowledgement: true,
                expectedServerTitles: [previous],
            }),
        );
        if (result !== "applied") throw assistanceError("renameSkipped");
        if ((await confirmedName(access, id)) !== desired) throw assistanceError("renameMismatch");
    } finally {
        target.refresh();
    }
}
