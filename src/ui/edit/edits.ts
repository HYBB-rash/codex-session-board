import type { BoardSnapshot, BoardWritePorts } from "../controller";
import { type BoardSession, sessionRevision } from "../session";
import type SessionEditor from "./SessionEditor.vue";

export interface EditorPorts {
    save(
        session: BoardSession,
        state: string | null,
        note: string,
        deferReason?: string,
    ): Promise<void>;
    refresh(session: BoardSession): Promise<BoardSession>;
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
    snapshot(): BoardSnapshot;
    request(path: "/api/sessions" | "/api/state", body?: object): Promise<unknown>;
    setSaving(value: boolean): void;
    canAdjust(session: BoardSession): boolean;
}

interface StateResult {
    ok?: boolean;
    session?: BoardSession;
}

function matchesCard(session: BoardSession) {
    return (row: BoardSession | undefined) =>
        row?.id === session.id &&
        row.accountScope === session.accountScope &&
        (row.hostId || "local") === (session.hostId || "local") &&
        (row.threadId || row.id) === (session.threadId || session.id);
}

async function persist(
    ports: EditsPorts,
    session: BoardSession,
    state: string | null,
    note?: string,
    deferReason?: string,
) {
    ports.invalidateSnapshot();
    const { version, inputVersion } = session;
    const result = (await ports.request(
        "/api/state",
        stateEdit(session, state, note, deferReason),
    )) as StateResult | null;
    const confirmed = result?.session;
    const data = ports.snapshot();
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
    data.sessions = data.sessions.map((row) => (matches(row) ? confirmed : row));
}

function boardEditorPorts(
    root: HTMLElement,
    fallback: () => HTMLElement,
    ports: EditsPorts,
    save: EditorPorts["save"],
): EditorPorts {
    return {
        async save(session, state, note, deferReason) {
            if (ports.busy()) throw new Error("已有操作正在执行，请稍后保存。");
            try {
                await save(session, state, note, deferReason);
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
            const surface = root.getRootNode() as ShadowRoot | Document;
            const row = Array.from(surface.querySelectorAll<HTMLElement>(".card")).find(
                (node) => node.getAttribute("data-id") === session.id,
            );
            const button = row?.querySelector<HTMLButtonElement>(
                '[data-action="adjust"]:not(:disabled)',
            );
            (button || fallback()).focus({ preventScroll: true });
        },
    };
}

export function createBoardEdits(
    root: HTMLElement,
    fallback: () => HTMLElement,
    openEditor: OpenEditor,
    ports: EditsPorts,
) {
    let savingId: string | undefined;
    async function save(
        session: BoardSession,
        state: string | null,
        note?: string,
        deferReason?: string,
    ) {
        savingId = session.id;
        ports.setSaving(true);
        try {
            ports.announce("");
            ports.render();
            await persist(ports, session, state, note, deferReason);
        } finally {
            savingId = undefined;
            ports.setSaving(false);
            ports.render();
        }
    }
    const editor = boardEditorPorts(root, fallback, ports, save);
    return {
        get savingId() {
            return savingId;
        },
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
                await save(session, state);
            } catch {
                return;
            } finally {
                await ports.load();
            }
        },
    };
}
