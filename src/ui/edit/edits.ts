import type { CloudWriteResult } from "../../extensions/desktop/cloud-mutation.js";
import type { BoardService } from "../../extensions/service.js";
import type { BoardSnapshot, BoardWritePorts } from "../controller";
import { type BoardSession, cardSelector, sessionRevision } from "../session";
import type SessionEditor from "./SessionEditor.vue";

export interface EditorPorts {
    save(session: BoardSession, edit: ReturnType<typeof stateEdit>): Promise<void>;
    refresh(session: BoardSession): Promise<BoardSession>;
    rename?(session: BoardSession, title: string): Promise<string>;
    closed(session: BoardSession): void;
}

export type OpenEditor = InstanceType<typeof SessionEditor>["open"];

export function stateEdit(
    session: BoardSession,
    state: string | null,
    note?: string,
    deferReason?: string,
) {
    return { ...sessionRevision(session), state, note, deferReason };
}

interface EditsPorts extends BoardWritePorts {
    request(
        path: "/api/sessions" | "/api/state" | "/api/cloud-rename",
        body?: object,
    ): Promise<unknown>;
    setSaving(id?: string): void;
    canAdjust(session: BoardSession): boolean;
}

type StateResult = Partial<Awaited<ReturnType<BoardService["update"]>>>;

function matchesCard(session: BoardSession) {
    return (row: BoardSession | undefined) =>
        row?.id === session.id &&
        row.accountScope === session.accountScope &&
        (row.hostId || "local") === (session.hostId || "local") &&
        (row.threadId || row.id) === (session.threadId || session.id);
}

export function confirmedSessionState(
    data: Pick<BoardSnapshot, "sessions" | "states">,
    session: BoardSession,
    receipt: unknown,
) {
    const { version, inputVersion } = session;
    const result = receipt as StateResult | null;
    const confirmed = result?.session;
    const matches = matchesCard(session);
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

export function createBoardEdits(
    root: HTMLElement,
    fallback: () => HTMLElement,
    openEditor: OpenEditor,
    ports: EditsPorts,
) {
    async function save(session: BoardSession, edit: ReturnType<typeof stateEdit>) {
        ports.setSaving(session.id);
        try {
            ports.announce("");
            ports.render();
            ports.invalidateSnapshot();
            const receipt = await ports.request("/api/state", edit);
            const data = ports.snapshot();
            const confirmed = confirmedSessionState(data, session, receipt);
            const matches = matchesCard(session);
            data.sessions = data.sessions.map((row) => (matches(row) ? confirmed : row));
        } finally {
            ports.setSaving();
            ports.render();
        }
    }
    const editor: EditorPorts = {
        async rename(session, title) {
            if (ports.busy()) throw new Error("已有操作正在执行，请稍后改名。");
            ports.invalidateSnapshot();
            const receipt = (await ports.request("/api/cloud-rename", {
                id: session.id,
                title,
                previousTitle: session.title,
            })) as CloudWriteResult;
            if (receipt.status === "confirmed") return receipt.row.title;
            if (receipt.status === "rejected") throw new Error(receipt.message);
            throw new Error("改名结果待核对，请关闭编辑窗口并刷新看板。");
        },
        async save(session, edit) {
            if (ports.busy()) throw new Error("已有操作正在执行，请稍后保存。");
            try {
                await save(session, edit);
            } catch (error) {
                throw new Error("本次修改需要重新核对。", { cause: error });
            }
        },
        async refresh(session) {
            const data = (await ports.request("/api/sessions")) as BoardSnapshot;
            const latest = data.sessions.find(matchesCard(session));
            if (!latest || !ports.canAdjust(latest))
                throw new Error("当前会话无法编辑，请关闭并刷新。");
            return latest;
        },
        closed(session) {
            ports.render();
            void ports.load();
            const surface = root.getRootNode() as ParentNode;
            const button = surface
                .querySelector(cardSelector(session.id))
                ?.querySelector<HTMLButtonElement>('[data-action="adjust"]:not(:disabled)');
            (button || fallback()).focus({ preventScroll: true });
        },
    };
    return {
        open(id: string, state?: string, current?: BoardSession) {
            if (ports.busy()) return;
            const { sessions, states } = ports.snapshot();
            const session = current || sessions.find((row) => row.id === id);
            if (!session) return;
            if (!ports.canAdjust(session)) {
                ports.announce("当前会话仅供查看，不能修改状态或备注。", true);
                return;
            }
            void openEditor(session, states, editor, state);
        },
        async move(session: BoardSession, state: string) {
            if (!ports.canAdjust(session)) return;
            try {
                await save(session, stateEdit(session, state));
            } catch {
                return;
            } finally {
                await ports.load();
            }
        },
    };
}
