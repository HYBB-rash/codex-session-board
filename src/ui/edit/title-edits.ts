import { nextTick, shallowReactive, watch } from "vue";
import type { LiveText } from "../../i18n/core.js";
import { diagnosticText, localizedError } from "../../i18n/diagnostics.js";
import { titleText } from "../../i18n/edit-title.js";
import type { BoardWritePorts } from "../controller";
import type { BoardPageOptions } from "../mount";
import {
    type BoardSession,
    cardSelector,
    confirmedSessionTitle,
    isCurrentBoardSession,
    userSessionTitle,
    withSessionTitle,
} from "../session";
import { matchesSession, type SessionChanges } from "../session-changes";
import type { EditorPorts } from "./edits";

interface TitlePorts extends BoardWritePorts {
    changes: SessionChanges;
    cloud: EditorPorts["rename"];
    canEdit(session: BoardSession): boolean;
    accept(session: BoardSession): void;
}

export interface TitleDraft {
    readonly card: BoardSession;
    readonly controller: AbortController;
    phase: "generating" | "editing" | "saving" | "waiting";
    text: string;
    error: LiveText;
}

function titleError(error: unknown, timeout: "generateTimeout" | "saveTimeout"): LiveText {
    return error instanceof Error && error.name === "TimeoutError"
        ? () => titleText(timeout)
        : diagnosticText(error);
}

function submittedTitle(card: BoardSession, text: string) {
    return card.source === "codex" ? text.trim().replace(/\s+/gu, " ") : text.trim();
}

type TitleIssue =
    | { kind: "tooLong"; limit: number }
    | { kind: "changed" | "waiting" | "unavailable" };

function lengthIssue(card: BoardSession, text: string): TitleIssue | undefined {
    const limit = card.source === "cloud" ? 200 : 60;
    return submittedTitle(card, text).length > limit ? { kind: "tooLong", limit } : undefined;
}

function authorized(card: BoardSession) {
    return (
        card.accountScope &&
        card.accessId &&
        card.threadId &&
        !card.archived &&
        !card.archivePending &&
        !card.archiveRestorePending &&
        card.readOnly === false &&
        card.canOpen !== false &&
        isCurrentBoardSession(card)
    );
}

export function createTitleEdits(
    root: HTMLElement,
    signal: AbortSignal,
    services: NonNullable<BoardPageOptions["titles"]>,
    ports: TitlePorts,
) {
    const drafts = shallowReactive(new Map<string, TitleDraft>());
    const field = (card: BoardSession) =>
        root.querySelector<HTMLInputElement>(
            `${cardSelector(card.id)} [data-action="title-draft"]`,
        );

    function offered(card: BoardSession) {
        if (!authorized(card) || services.available?.(card) === false) return false;
        if (card.source === "cloud")
            return !!(
                ports.cloud &&
                card.canRename &&
                confirmedSessionTitle(card) === userSessionTitle(card)
            );
        return card.source === "codex" && !card.titleFromPreview && card.canRename !== false;
    }

    function current(card: BoardSession) {
        const snapshot = ports.snapshot();
        if (signal.aborted || snapshot.offline || snapshot.accountScope !== card.accountScope)
            return;
        const live = snapshot.sessions.find((row) => matchesSession(card, row));
        return live && authorized(live) ? live : undefined;
    }

    function close(draft: TitleDraft) {
        const { card } = draft;
        if (drafts.get(card.id) !== draft) return;
        drafts.delete(card.id);
        draft.controller.abort();
        const selector = cardSelector(card.id);
        const focused = (root.getRootNode() as Document | ShadowRoot).activeElement;
        if (!focused?.closest(`${selector} [data-card-title-editor]`)) return;
        void nextTick().then(() => {
            if (!current(card)) return;
            const row = root.querySelector(selector);
            const target =
                row?.querySelector<HTMLButtonElement>('[data-action="suggest-title"]:enabled') ??
                row?.querySelector<HTMLButtonElement>(".card-title:enabled");
            target?.focus({ preventScroll: true });
        });
    }

    const stop = watch(
        ports.snapshot,
        () => {
            for (const draft of drafts.values()) {
                const live = current(draft.card);
                if (
                    !live ||
                    (draft.phase === "waiting" && confirmedSessionTitle(live) === draft.text.trim())
                )
                    close(draft);
            }
        },
        { flush: "sync" },
    );
    signal.addEventListener(
        "abort",
        () => {
            stop();
            for (const draft of drafts.values()) draft.controller.abort();
            drafts.clear();
        },
        { once: true },
    );

    async function start(card: BoardSession) {
        const live = current(card);
        if (
            !live ||
            userSessionTitle(live) !== userSessionTitle(card) ||
            !offered(live) ||
            !ports.canEdit(live) ||
            drafts.has(card.id)
        )
            return;
        const draft = shallowReactive<TitleDraft>({
            card: live,
            controller: new AbortController(),
            phase: "generating",
            text: "",
            error: "",
        });
        drafts.set(card.id, draft);
        void nextTick().then(() => field(card)?.focus({ preventScroll: true }));
        try {
            const suggestion = await services.suggest(live, draft.controller.signal);
            const text = suggestion?.trim().replace(/[\r\n]+/g, " ");
            if (draft.controller.signal.aborted) return;
            if (!text) throw localizedError(() => titleText("empty"));
            draft.text = text;
            draft.phase = "editing";
            await nextTick();
            if (!draft.controller.signal.aborted && field(card)?.matches(":focus"))
                field(card)?.select();
        } catch (error) {
            if (draft.controller.signal.aborted) return;
            close(draft);
            ports.announce(titleError(error, "generateTimeout"), true, live);
        }
    }

    function issue(draft: TitleDraft): TitleIssue | undefined {
        const { card, text, phase } = draft;
        if (phase === "saving" || phase === "generating") return;
        const live = current(card);
        if (!live || confirmedSessionTitle(live) !== userSessionTitle(card))
            return { kind: "changed" };
        if (phase === "waiting" && !ports.cloud?.canRetry(live)) return { kind: "waiting" };
        if (!offered(live) || !ports.canEdit(live)) return { kind: "unavailable" };
        return lengthIssue(card, text);
    }

    async function renameCodex(card: BoardSession, title: string) {
        const done = ports.changes.patch(card.accountScope, card, { title });
        ports.invalidateSnapshot();
        try {
            await services.rename(card, title);
            const live = current(card);
            if (live && userSessionTitle(live) === userSessionTitle(card))
                ports.accept(withSessionTitle(live, title));
            else if (userSessionTitle(live) !== title)
                throw localizedError(() => titleText("conflict"));
        } finally {
            ports.invalidateSnapshot();
            done();
        }
    }

    async function save(card: BoardSession, title: string) {
        if (card.source === "codex") {
            await renameCodex(card, title);
            return true;
        }
        const result = await ports.cloud?.submit(card, title);
        const live = current(card);
        return result === title || (live && confirmedSessionTitle(live) === title);
    }

    async function submit(draft: TitleDraft) {
        const { card, phase } = draft;
        const title = submittedTitle(card, draft.text);
        if (
            !title ||
            phase === "saving" ||
            phase === "generating" ||
            draft.controller.signal.aborted ||
            issue(draft)
        )
            return;
        const live = current(card);
        if (!live) return;
        if (title === userSessionTitle(live)) return close(draft);
        field(live)?.focus({ preventScroll: true });
        draft.phase = "saving";
        draft.error = "";
        try {
            if (await save(live, title)) close(draft);
            else draft.phase = "waiting";
        } catch (error) {
            if (draft.controller.signal.aborted) return;
            draft.phase = phase;
            draft.error = titleError(error, "saveTimeout");
        }
    }

    return {
        offered,
        start,
        submit,
        issue,
        close,
        draft(card: BoardSession) {
            const edit = drafts.get(card.id);
            return edit && matchesSession(card, edit.card) ? edit : undefined;
        },
    };
}
