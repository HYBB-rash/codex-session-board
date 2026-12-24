import { nextTick } from "vue";
import { errorText } from "../../error-text.js";
import type { CloudWriteResult } from "../../extensions/desktop/cloud-mutation.js";
import type { BoardService } from "../../extensions/service.js";
import type { BoardSnapshot, BoardWritePorts } from "../controller";
import {
    type BoardSession,
    canChooseSessionState,
    canResumeCloud,
    cardSelector,
    sessionRevision,
} from "../session";
import {
    matchesSession,
    matchesSessionEdit,
    matchesSessionMove,
    type SessionChanges,
} from "../session-changes";
import { retainCloudPlacement } from "./drafts";
import type SessionEditor from "./SessionEditor.vue";

export type CardField = "edit-note" | "rename" | "edit-defer-reason" | "deferred";

export interface EditorPorts {
    present(session: BoardSession): boolean;
    reason?: {
        save(session: BoardSession, reason: string): Promise<void>;
        button(session: BoardSession): HTMLButtonElement | undefined;
        current(session: BoardSession): BoardSession | undefined;
    };
    save(session: BoardSession, edit: ReturnType<typeof stateEdit>): Promise<void>;
    refresh(session: BoardSession): Promise<BoardSession>;
    rename?: {
        submit(session: BoardSession, title: string): Promise<string | undefined>;
        confirmedTitle(session: BoardSession): string | undefined;
        canRetry(session: BoardSession): boolean;
    };
    closed(session: BoardSession, field: CardField): void;
    failed(message: string, session: BoardSession): void;
}

export type OpenEditor = InstanceType<typeof SessionEditor>["open"];

export function stateEdit(
    session: BoardSession,
    state: string | null | undefined,
    note?: string,
    deferReason?: string,
) {
    return { ...sessionRevision(session), state, ...(note !== undefined && { note }), deferReason };
}

interface EditsPorts extends BoardWritePorts {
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
        throw new Error("保存回执缺少有效卡片，请刷新核对。");
    const current = data.sessions.find(matches);
    if (
        confirmed.version <= version ||
        confirmed.version < (current?.version ?? 0) ||
        confirmed.inputVersion < Math.max(inputVersion, current?.inputVersion ?? 0)
    )
        throw new Error("收到旧保存回执，请重新核对当前卡片。");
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

function editWasSaved(
    current: BoardSession | undefined,
    initial: BoardSession,
    state: string | null | undefined,
    note: string,
    deferReason: string | null,
) {
    return (
        current &&
        current.version > initial.version &&
        current.note === note &&
        (state === null
            ? current.cloudManaged && current.manual === false && current.state !== null
            : state === undefined || current.state === state) &&
        (state !== "deferred" || (current.deferReason ?? null) === deferReason)
    );
}

function cloudEditRequest(
    session: BoardSession,
    edit: ReturnType<typeof stateEdit>,
    state: string,
) {
    const { state: _choice, deferReason, ...revision } = edit;
    if (!canChooseSessionState(session, state)) throw new Error("当前无法调整此会话");
    if (state === session.state)
        return { ...revision, intent: "save-note", note: edit.note ?? session.note };
    return { ...revision, intent: "set-cloud-state", cloudState: state, deferReason };
}

function codexEditRequest(session: BoardSession, edit: ReturnType<typeof stateEdit>) {
    const { state, deferReason, ...revision } = edit;
    if (state === undefined || state === session.state)
        return { ...revision, intent: "save-note", note: edit.note ?? session.note };
    if (state === "deferred" && session.canDefer && canChooseSessionState(session, state))
        return { ...revision, intent: "defer", deferReason };
    const target = state ?? session.automaticState;
    if (session.state === "deferred" && target && canChooseSessionState(session, target))
        return { ...revision, intent: "resume-automatic" };
    throw new Error("会话状态由已确认的执行事实决定");
}

function sessionEditRequest(session: BoardSession, edit: ReturnType<typeof stateEdit>) {
    const { state, deferReason: _reason, ...revision } = edit;
    if (!session.lifecycleManaged || state === undefined) {
        if (state !== undefined && state !== session.state) throw new Error("此会话仅可编辑备注");
        return { ...revision, intent: "save-note", note: edit.note ?? session.note };
    }
    if (!session.cloudManaged) return codexEditRequest(session, edit);
    return state === null
        ? { ...revision, intent: "resume-automatic" }
        : cloudEditRequest(session, edit, state);
}

function editedState(
    session: BoardSession,
    edit: ReturnType<typeof stateEdit>,
    intent: string,
    sessions: BoardSession[],
) {
    if (intent === "save-note") return;
    if (
        !matchesSessionMove(
            session,
            sessions.find((row) => row.id === session.id),
        )
    )
        throw new Error("会话状态已变化，请重新选择。");
    if (intent === "resume-automatic" && !session.cloudManaged) return session.automaticState;
    return edit.state;
}

function pendingEdit(state: string | null | undefined, note: string, deferReason: string | null) {
    if (state === undefined) return { note };
    if (state === null) return {};
    return { state, note, deferReason };
}

export async function saveSessionEdit(
    ports: Pick<EditsPorts, "changes" | "request" | "invalidateSnapshot" | "load"> & {
        snapshot(): Pick<BoardSnapshot, "accountScope" | "sessions" | "states">;
        accept(session: BoardSession): void;
    },
    session: BoardSession,
    edit: ReturnType<typeof stateEdit>,
) {
    const request = sessionEditRequest(session, edit);
    const { accountScope, sessions } = ports.snapshot();
    const state = editedState(session, edit, request.intent, sessions);
    const note = edit.note?.trim() ?? session.note;
    const deferReason = state === "deferred" ? (edit.deferReason ?? null) : null;
    const patch = pendingEdit(state, note, deferReason);
    const confirmedPlacement = retainCloudPlacement(session, state, edit.deferReason);
    const done = ports.changes.patch(accountScope, session, patch);
    ports.invalidateSnapshot();
    let rollbackOnFailure = !session.cloudManaged;
    try {
        const receipt = await ports.request("/api/state", request);
        rollbackOnFailure = false;
        const data = ports.snapshot();
        if (data.accountScope !== accountScope) throw new Error("看板账号已变更");
        const confirmed = confirmedSessionState(data, session, receipt);
        const next =
            state === undefined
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
        if (
            data.accountScope !== accountScope ||
            !editWasSaved(current, session, state, note, deferReason)
        )
            throw error;
    } finally {
        ports.invalidateSnapshot();
        done();
    }
    confirmedPlacement?.();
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
        throw new Error("原搁置已变化，请重新核对当前会话。");
    if (reason === (current.deferReason ?? "")) return;
    const done = ports.changes.patch(accountScope, session, { deferReason: reason || null });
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
            throw new Error("原搁置已变化，请重新核对当前会话。");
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
}

function confirmedTitle(card?: BoardSession) {
    return card?.confirmedCloudTitle ?? card?.title;
}

function canEditField(session: BoardSession, field: CardField) {
    switch (field) {
        case "edit-note":
            return true;
        case "rename":
            return session.canRename === true;
        case "edit-defer-reason":
            return session.state === "deferred" && session.lifecycleManaged === true;
        case "deferred":
            return session.state !== "deferred" && canChooseSessionState(session, field);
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
            if (root.isConnected) ports.announce(errorText(error), true);
            return undefined;
        } finally {
            verifyingEdit = false;
        }
    }

    function acceptTitle(session: BoardSession, title: string) {
        const current = currentSession(session);
        if (!current) return;
        const confirmed = confirmedTitle(current);
        if (confirmed !== session.title) return confirmed === title ? title : undefined;
        ports.accept({ ...current, title, confirmedCloudTitle: title });
        return title;
    }
    async function readBackTitle(session: BoardSession, desired: string) {
        await ports.load();
        if (confirmedTitle(currentSession(session)) === desired) return desired;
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
        if (receipt.status === "confirmed") return acceptTitle(session, receipt.row.title);
        if (receipt.status === "rejected") throw new Error(receipt.message);
        return readBackTitle(session, desired);
    }
    const editor: EditorPorts = {
        reason: {
            save: (session, reason) => saveReason(ports, session, reason),
            current: (session) =>
                ports.snapshot().sessions.find((row) => matchesSession(session, row)),
            button(session) {
                if (!editor.present(session)) return;
                return (
                    root.querySelector<HTMLButtonElement>(
                        `${cardSelector(session.id)} [data-action="edit-defer-reason"]`,
                    ) ?? undefined
                );
            },
        },
        present: (session) =>
            ports.snapshot().sessions.some((row) => !row.archived && matchesSession(session, row)),
        rename: {
            confirmedTitle: (session) => confirmedTitle(currentSession(session)),
            canRetry: (session) => currentSession(session)?.cloudWriteRetry === true,
            async submit(session, title) {
                if (ports.busy()) throw new Error("已有操作正在执行，请稍后改名。");
                const desired = title.trim();
                if (!desired || desired.length > 200)
                    throw new Error("请输入 1 至 200 字的会话标题");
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
        async save(session, edit) {
            if (ports.busy()) throw new Error("已有操作正在执行，请稍后保存。");
            await saveSessionEdit(ports, session, edit);
        },
        async refresh(session) {
            const data = (await ports.request("/api/sessions")) as BoardSnapshot;
            const latest = data.sessions.find((row) => matchesSession(session, row));
            if (!latest || !ports.canOpenEditor(latest))
                throw new Error("当前会话无法编辑，请关闭并刷新。");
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
                card?.querySelector<HTMLButtonElement>(".card-title:enabled");
            (button || fallback()).focus({ preventScroll: true });
        },
    };
    return {
        async open(card: BoardSession, field: CardField) {
            if (ports.busy() || verifyingEdit) return;
            const selected = currentSession(card);
            if (!selected) return;
            const session = selected.canVerifyCloudEdit
                ? await verifyEditorTarget(selected)
                : selected;
            if (!session || !root.isConnected || ports.busy()) return;
            if (!ports.canOpenEditor(session) || !canEditField(session, field)) {
                ports.announce("当前会话仅供查看，不能修改状态或备注。", true);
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
                await saveSessionEdit(ports, session, stateEdit(session, state));
            } catch (error) {
                ports.announce(errorText(error), true);
            }
        },
    };
}
