import {
    codexAccess,
    codexContext,
    recentMessages,
    saveCardTitle,
    suggestCardTitle,
} from "../../../extensions/desktop/card-titles";
import { generationAccess } from "../../../extensions/desktop/generation-access";
import { hostId, isRemoteControl } from "../../../extensions/desktop/identity";
import { polishTranscript } from "../../../extensions/desktop/sticky-polish";
import { availableModels, generateCleanup } from "../../../extensions/desktop/text-generation";
import { generationEntry } from "../../../extensions/desktop/title-generation";
import { recentWorkMessages } from "../../../extensions/desktop/work-messages";
import { assistanceError } from "../../../i18n/assistance";
import type { DesktopBoardAccess } from "../../../runtime/preload";
import { whileActive } from "../../../runtime/requests";
import { polishPreferences } from "../../edit/polish-preferences";
import type { BoardPageOptions } from "../../mount";
import type { BoardSession } from "../../session";

type Assistance = Pick<BoardPageOptions, "titles" | "polish" | "polishModels">;

function available(session: BoardSession) {
    if (session.source === "cloud") return session.cloudSource === "work" && !!session.cloudManaged;
    const host = session.hostId && hostId(session.hostId);
    return session.source === "codex" && !!host && !isRemoteControl(host);
}

function current(board: DesktopBoardAccess, session: BoardSession) {
    const { accountScope, accessId, id } = session;
    if (!available(session) || !accessId || !accountScope || board.accountScope() !== accountScope)
        throw assistanceError("sessionChanged");
    if (session.source === "cloud") {
        const visit = board.workVisit();
        if (!visit || accessId !== JSON.stringify([visit, id, "tpp"]))
            throw assistanceError("workWindow");
    }
    return { accountScope, accessId, id };
}

async function targetFor(board: DesktopBoardAccess, session: BoardSession, signal: AbortSignal) {
    const { id, accountScope, accessId } = current(board, session);
    const target = await whileActive(signal, () => board.titleTarget(id, accountScope, accessId));
    const card = target.check();
    if (
        card.threadId !== session.threadId ||
        card.hostId !== session.hostId ||
        card.title !== session.title
    )
        throw assistanceError("targetChanged");
    return target;
}

async function suggestion(board: DesktopBoardAccess, session: BoardSession, signal: AbortSignal) {
    const { accountScope } = current(board, session);
    if (session.source === "cloud") {
        const access = await generationAccess(accountScope, signal);
        const messages = await recentWorkMessages(session, signal);
        current(board, session);
        const text = await suggestCardTitle(access, session.title, { messages });
        current(board, session);
        return text;
    }
    const target = await targetFor(board, session, signal);
    const access = await codexAccess(target, signal);
    return suggestCardTitle(access, session.title, await codexContext(access, target));
}

async function lastReply(board: DesktopBoardAccess, session: BoardSession, signal: AbortSignal) {
    const messages =
        session.source === "cloud"
            ? await recentWorkMessages(session, signal)
            : await targetFor(board, session, signal)
                  .then((target) => target.recent())
                  .then(recentMessages);
    return messages.findLast((message) => message.role === "assistant")?.text;
}

async function cleanSpeech(
    board: DesktopBoardAccess,
    session: BoardSession,
    raw: string,
    existingText: string,
    signal: AbortSignal,
) {
    const { accountScope } = current(board, session);
    const { enabled, model } = polishPreferences(accountScope);
    if (!enabled) return raw;
    const access = await generationAccess(accountScope, signal);
    const pending = AbortSignal.any([access.signal, AbortSignal.timeout(1400)]);
    const reply = await whileActive(pending, () => lastReply(board, session, pending)).catch(
        () => undefined,
    );
    current(board, session);
    access.check();
    const output = await polishTranscript(
        raw,
        { title: session.title, reply, existingText },
        (instructions, input) => generateCleanup(access, model, instructions, input),
    );
    current(board, session);
    access.check();
    return output;
}

export function desktopAssistance(
    board: DesktopBoardAccess | undefined,
    lifetime: AbortSignal,
): Assistance {
    if (!board || !generationEntry()) return {};
    return {
        titles: {
            available,
            suggest(session, cancel) {
                const signal = AbortSignal.any([lifetime, cancel, AbortSignal.timeout(20000)]);
                return whileActive(signal, () => suggestion(board, session, signal));
            },
            async rename(session, title) {
                const signal = AbortSignal.any([lifetime, AbortSignal.timeout(20000)]);
                const target = await targetFor(board, session, signal);
                const access = await codexAccess(target, signal);
                await saveCardTitle(access, target, session.title, title);
            },
        },
        async polishModels(scope, cancel) {
            const signal = AbortSignal.any([lifetime, cancel, AbortSignal.timeout(6500)]);
            return whileActive(signal, async () => {
                if (!scope || scope !== board.accountScope())
                    throw assistanceError("accountChanged");
                return availableModels(await generationAccess(scope, signal));
            });
        },
        polish(session, raw, existingText, cancel) {
            const signal = AbortSignal.any([lifetime, cancel]);
            return cleanSpeech(board, session, raw, existingText, signal).catch(() => raw);
        },
    };
}
