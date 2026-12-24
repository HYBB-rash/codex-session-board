import { nextTick } from "vue";
import type { CloudWriteResult } from "../../extensions/desktop/cloud-mutation.js";
import type { BoardService } from "../../extensions/service.js";
import type { LiveText } from "../../i18n/core.js";
import { diagnosticText, localizedError } from "../../i18n/diagnostics.js";
import { editIssue } from "../../i18n/edit.js";
import type { BoardSnapshot, BoardWritePorts } from "../controller";
import {
    type BoardSession,
    canChooseSessionState,
    canResumeCloud,
    cardSelector,
    confirmedSessionTitle,
    sessionRevision,
    userSessionTitle,
    withSessionTitle,
} from "../session";
import {
    matchesSession,
    matchesSessionEdit,
    matchesSessionMove,
    type SessionChanges,
} from "../session-changes";
import { chooseStickyPrompt } from "../shared/card/sticky-prompts";
import type { BoardDictation } from "./board-voice";
import { retainCloudReason } from "./drafts";
import type SessionEditor from "./SessionEditor.vue";

export type CardField = "edit-note" | "rename" | "edit-defer-reason";

export interface EditorPorts {
    present(session: BoardSession): boolean;
    reason: {
        dictate: BoardDictation;
        polish?(
            session: BoardSession,
            transcript: string,
            existingText: string,
            signal: AbortSignal,
        ): Promise<string>;
        save(session: BoardSession, reason: string): Promise<void>;
        paper(session: BoardSession): HTMLElement | undefined;
        current(session: BoardSession): BoardSession | undefined;
    };
    save(session: BoardSession, note: string): Promise<void>;
    refresh(session: BoardSession): Promise<BoardSession>;
    rename?: {
        submit(session: BoardSession, title: string): Promise<string | undefined>;
        confirmedTitle(session: BoardSession): string | undefined;
        canRetry(session: BoardSession): boolean;
    };
    closed(session: BoardSession, field: CardField): void;
    failed(message: LiveText, session: BoardSession): void;
}

export type OpenEditor = InstanceType<typeof SessionEditor>["open"];

type SessionEdit = { state: string | null; note?: never } | { note: string; state?: never };

interface EditsPorts extends BoardWritePorts {
    polish?: EditorPorts["reason"]["polish"];
    dictate: BoardDictation;
    request(
        path: "/api/sessions" | "/api/state" | "/api/cloud-rename" | "/api/cloud-verify-edit",
        body?: object,
    ): Promise<unknown>;
    changes: SessionChanges;
    accept(session: BoardSession): void;
    canAdjust(session: BoardSession): boolean;
    canOpenEditor(session: BoardSession): boolean;
}

type StateResult = Partial<Awaited<ReturnType<BoardService["update"]>>>;

export function confirmedSessionState(
    data: Pick<BoardSnapshot, "sessions" | "states">,
    session: BoardSession,
    receipt: unknown,
) {
    const { version, inputVersion } = session;
    const result = receipt as StateResult | null;
    const confirmed = result?.session;
    const matches = (row: BoardSession) => matchesSession(session, row);
    if (
        result?.ok !== true ||
        !confirmed ||
        !matches(confirmed) ||
        typeof confirmed.note !== "string" ||
        !Number.isSafeInteger(confirmed.version) ||
        !Number.isSafeInteger(confirmed.inputVersion) ||
        !(confirmed.state === null || Object.hasOwn(data.states, confirmed.state))
    )
        throw localizedError(() => editIssue("missingCard"));
    const current = data.sessions.find(matches);
    if (
        confirmed.version <= version ||
        confirmed.version < (current?.version ?? 0) ||
        confirmed.inputVersion < Math.max(inputVersion, current?.inputVersion ?? 0)
    )
        throw localizedError(() => editIssue("outdated"));
    return confirmed;
}

function noteReceipt(current: BoardSession | undefined, confirmed: BoardSession) {
    return (
        current && {
            ...current,
            note: confirmed.note,
            inputVersion: confirmed.inputVersion,
            sectionVersion: confirmed.sectionVersion,
            version: confirmed.version,
        }
    );
}

function editWasSaved(current: BoardSession | undefined, initial: BoardSession, edit: SessionEdit) {
    if (!current || current.version <= initial.version) return false;
    if (edit.state === undefined) return current.note === edit.note.trim();
    if (current.note !== initial.note) return false;
    if (edit.state === null)
        return current.cloudManaged && current.manual === false && current.state !== null;
    return current.state === edit.state && (edit.state !== "deferred" || !current.deferReason);
}

function sessionEditRequest(session: BoardSession, edit: SessionEdit, sessions: BoardSession[]) {
    const revision = sessionRevision(session);
    const { state } = edit;
    if (state === undefined) return { ...revision, intent: "save-note", note: edit.note };
    const current = sessions.find((row) => matchesSession(session, row));
    if (!matchesSessionMove(session, current)) throw localizedError(() => editIssue("changed"));
    if (state === null) {
        if (!current || !canResumeCloud(current)) throw localizedError(() => editIssue("resume"));
        return { ...revision, intent: "resume-automatic" };
    }
    if (state === session.state || !canChooseSessionState(session, state))
        throw localizedError(() => editIssue("move"));
    if (session.cloudManaged) return { ...revision, intent: "set-cloud-state", cloudState: state };
    return { ...revision, intent: state === "deferred" ? "defer" : "resume-automatic" };
}

function pendingEdit(edit: SessionEdit) {
    if (edit.state === undefined) return { note: edit.note.trim() };
    if (edit.state === null) return {};
    return { state: edit.state, deferReason: null };
}

export async function saveSessionEdit(
    ports: Pick<EditsPorts, "changes" | "request" | "invalidateSnapshot" | "load"> & {
        snapshot(): Pick<BoardSnapshot, "accountScope" | "sessions" | "states">;
        accept(session: BoardSession): void;
    },
    session: BoardSession,
    edit: SessionEdit,
) {
    const { accountScope, sessions } = ports.snapshot();
    const request = sessionEditRequest(session, edit, sessions);
    const done = ports.changes.patch(accountScope, session, pendingEdit(edit));
    if (edit.state === "deferred") chooseStickyPrompt(session);
    ports.invalidateSnapshot();
    let rollbackOnFailure = !session.cloudManaged;
    try {
        const receipt = await ports.request("/api/state", request);
        rollbackOnFailure = false;
        const data = ports.snapshot();
        if (data.accountScope !== accountScope) throw localizedError(() => editIssue("account"));
        const confirmed = confirmedSessionState(data, session, receipt);
        const next =
            edit.state === undefined
                ? noteReceipt(
                      data.sessions.find((row) => matchesSession(session, row)),
                      confirmed,
                  )
                : confirmed;
        if (next) ports.accept(next);
    } catch (error) {
        if (rollbackOnFailure) done.rollback();
        ports.invalidateSnapshot();
        await ports.load();
        const data = ports.snapshot();
        const current = data.sessions.find((row) => matchesSession(session, row));
        if (data.accountScope !== accountScope || !editWasSaved(current, session, edit))
            throw error;
    } finally {
        ports.invalidateSnapshot();
        done();
    }
}

function reasonSaved(card: BoardSession | undefined, previous: BoardSession, reason: string) {
    return (
        card &&
        matchesSession(previous, card) &&
        !card.archived &&
        card.version === previous.version + 1 &&
        card.inputVersion === previous.inputVersion &&
        card.state === "deferred" &&
        (card.deferReason ?? "") === reason &&
        card.note === previous.note
    );
}

async function saveReason(ports: EditsPorts, session: BoardSession, reason: string) {
    const { accountScope, sessions } = ports.snapshot();
    const current = sessions.find((row) => matchesSession(session, row));
    if (
        !current ||
        session.state !== "deferred" ||
        !matchesSessionMove(session, current) ||
        !ports.canOpenEditor(current)
    )
        throw localizedError(() => editIssue("deferral"));
    if (reason === (current.deferReason ?? "")) return;
    const done = ports.changes.patch(accountScope, session, { deferReason: reason || null });
    const confirmedReason = retainCloudReason(session, reason);
    ports.invalidateSnapshot();
    try {
        const receipt = await ports.request("/api/state", {
            ...sessionRevision(session),
            intent: "edit-defer-reason",
            deferReason: reason,
        });
        const data = ports.snapshot();
        const confirmed = confirmedSessionState(data, session, receipt);
        const latest = data.sessions.find((row) => matchesSession(session, row));
        if (
            data.accountScope !== accountScope ||
            !reasonSaved(confirmed, session, reason) ||
            !latest ||
            (!matchesSessionMove(session, latest) && !reasonSaved(latest, session, reason))
        )
            throw localizedError(() => editIssue("deferral"));
        ports.accept({
            ...latest,
            version: confirmed.version,
            sectionVersion: confirmed.sectionVersion,
            deferReason: reason || null,
        });
    } catch (error) {
        done.rollback();
        ports.invalidateSnapshot();
        await ports.load();
        const data = ports.snapshot();
        if (
            data.accountScope !== accountScope ||
            !data.sessions.some((row) => reasonSaved(row, session, reason))
        )
            throw error;
    } finally {
        ports.invalidateSnapshot();
        done();
    }
    confirmedReason?.();
}

function canEditField(session: BoardSession, field: CardField) {
    switch (field) {
        case "edit-note":
            return true;
        case "rename":
            return session.canRename === true;
        case "edit-defer-reason":
            return session.state === "deferred" && session.lifecycleManaged === true;
    }
}

export function createBoardEdits(
    root: HTMLElement,
    fallback: () => HTMLElement,
    openEditor: OpenEditor,
    ports: EditsPorts,
) {
    let verifyingEdit = false;
    const currentSession = (session: BoardSession) =>
        ports.snapshot().sessions.find((row) => matchesSessionEdit(session, row));

    async function verifyEditorTarget(session: BoardSession) {
        verifyingEdit = true;
        try {
            await ports.request("/api/cloud-verify-edit", { id: session.id });
            ports.invalidateSnapshot();
            await ports.load();
            return currentSession(session);
        } catch (error) {
            if (root.isConnected) ports.announce(diagnosticText(error), true);
            return undefined;
        } finally {
            verifyingEdit = false;
        }
    }

    function acceptTitle(session: BoardSession, title: string) {
        const current = currentSession(session);
        if (!current) return;
        const confirmed = confirmedSessionTitle(current);
        if (confirmed !== userSessionTitle(session)) return confirmed === title ? title : undefined;
        ports.accept({ ...withSessionTitle(current, title), confirmedCloudTitle: title });
        return title;
    }
    async function readBackTitle(session: BoardSession, desired: string) {
        await ports.load();
        if (confirmedSessionTitle(currentSession(session)) === desired) return desired;
        return undefined;
    }
    function renameIsPending(session: BoardSession, desired: string) {
        const current = currentSession(session);
        return current?.title === desired && current.confirmedCloudTitle !== undefined;
    }
    async function submitTitle(session: BoardSession, desired: string) {
        let receipt: CloudWriteResult;
        try {
            receipt = (await ports.request("/api/cloud-rename", {
                id: session.id,
                title: desired,
                previousTitle: session.title,
                sectionVersion: session.sectionVersion,
            })) as CloudWriteResult;
        } catch (error) {
            const confirmed = await readBackTitle(session, desired);
            if (confirmed !== undefined || renameIsPending(session, desired)) return confirmed;
            throw error;
        }
        if (receipt.status === "confirmed" && !receipt.row.titleMissing)
            return acceptTitle(session, receipt.row.title);
        if (receipt.status === "rejected") throw new Error(receipt.message);
        return readBackTitle(session, desired);
    }
    const editor: EditorPorts = {
        reason: {
            dictate: ports.dictate,
            ...(ports.polish && { polish: ports.polish }),
            save: (session, reason) => saveReason(ports, session, reason),
            current: (session) =>
                ports.snapshot().sessions.find((row) => matchesSession(session, row)),
            paper(session) {
                if (!editor.present(session)) return;
                return (
                    root.querySelector<HTMLElement>(`${cardSelector(session.id)} .sticky-paper`) ??
                    undefined
                );
            },
        },
        present: (session) =>
            ports.snapshot().sessions.some((row) => !row.archived && matchesSession(session, row)),
        rename: {
            confirmedTitle: (session) => confirmedSessionTitle(currentSession(session)),
            canRetry: (session) => currentSession(session)?.cloudWriteRetry === true,
            async submit(session, title) {
                if (ports.busy()) throw localizedError(() => editIssue("busyRename"));
                const desired = title.trim();
                if (!desired || desired.length > 200)
                    throw localizedError(() => editIssue("titleLength"));
                const done = ports.changes.patch(ports.snapshot().accountScope, session, {
                    title: desired,
                });
                ports.invalidateSnapshot();
                try {
                    return await submitTitle(session, desired);
                } finally {
                    ports.invalidateSnapshot();
                    done();
                }
            },
        },
        async save(session, note) {
            if (ports.busy()) throw localizedError(() => editIssue("busySave"));
            await saveSessionEdit(ports, session, { note });
        },
        async refresh(session) {
            const data = (await ports.request("/api/sessions")) as BoardSnapshot;
            const latest = data.sessions.find((row) => matchesSession(session, row));
            if (!latest || !ports.canOpenEditor(latest))
                throw localizedError(() => editIssue("unavailable"));
            return latest;
        },
        failed(message) {
            ports.announce(message, true);
        },
        async closed(session, field) {
            ports.render();
            await nextTick();
            if (!root.isConnected) return;
            const card = editor.present(session)
                ? root.querySelector(cardSelector(session.id))
                : null;
            const button =
                card?.querySelector<HTMLButtonElement>(`[data-action="${field}"]:enabled`) ??
                card?.querySelector<HTMLButtonElement>(".card-more:enabled") ??
                card?.querySelector<HTMLButtonElement>(".card-title:enabled");
            (button || fallback()).focus({ preventScroll: true });
        },
    };
    return {
        reason: editor.reason,
        rename: editor.rename,
        async open(card: BoardSession, field: CardField) {
            if (ports.busy() || verifyingEdit) return;
            const selected = currentSession(card);
            if (!selected) return;
            const session = selected.canVerifyCloudEdit
                ? await verifyEditorTarget(selected)
                : selected;
            if (!session || !root.isConnected || ports.busy()) return;
            if (!ports.canOpenEditor(session) || !canEditField(session, field)) {
                ports.announce(() => editIssue("readOnly"), true);
                return;
            }
            await openEditor(session, editor, field);
        },
        async move(session: BoardSession, state: string | null) {
            const latest = currentSession(session);
            if (!latest || !matchesSessionMove(session, latest) || !ports.canAdjust(latest)) return;
            if (state === null && !canResumeCloud(latest)) return;
            try {
                ports.announce("");
                await saveSessionEdit(ports, session, { state });
            } catch (error) {
                ports.announce(diagnosticText(error), true);
            }
        },
    };
}
