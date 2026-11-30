import type { BoardSnapshot } from "../controller";
import type { BoardSession } from "../session";
import { type EditorPorts, mountCardEditor } from "./mount";

interface EditsPorts {
    snapshot(): BoardSnapshot;
    invalidateSnapshot(): void;
    request(path: "/api/sessions" | "/api/state", body?: object): Promise<unknown>;
    setSaving(value: boolean): void;
    busy(): boolean;
    canAdjust(session: BoardSession): boolean;
    announce(message: string, error?: boolean): void;
    render(): void;
    load(): Promise<void>;
}

interface StateResult {
    ok?: boolean;
    session?: BoardSession;
}

function sameCard(row: BoardSession | undefined, session: BoardSession) {
    return (
        row?.id === session.id &&
        row.accountScope === session.accountScope &&
        (row.hostId || "local") === (session.hostId || "local") &&
        (row.threadId || row.id) === (session.threadId || session.id)
    );
}

async function persist(
    ports: EditsPorts,
    session: BoardSession,
    state: string | null,
    note?: string,
    deferReason?: string,
) {
    ports.invalidateSnapshot();
    const { version, inputVersion, sectionVersion } = session;
    const result = (await ports.request("/api/state", {
        id: session.id,
        state,
        note,
        deferReason,
        version,
        inputVersion,
        sectionVersion,
    })) as StateResult | null;
    const confirmed = result?.session;
    const data = ports.snapshot();
    if (
        result?.ok !== true ||
        !confirmed ||
        !sameCard(confirmed, session) ||
        typeof confirmed.note !== "string" ||
        !Number.isSafeInteger(confirmed.version) ||
        !Number.isSafeInteger(confirmed.inputVersion) ||
        !(confirmed.state === null || Object.hasOwn(data.states, confirmed.state))
    )
        throw new Error("保存回执缺少有效卡片，请刷新核对。");
    const current = data.sessions.find((row) => sameCard(row, session));
    if (
        confirmed.version <= version ||
        confirmed.version < (current?.version ?? 0) ||
        confirmed.inputVersion < Math.max(inputVersion, current?.inputVersion ?? 0)
    )
        throw new Error("收到旧保存回执，请重新核对当前卡片。");
    data.sessions = data.sessions.map((row) => (sameCard(row, session) ? confirmed : row));
}

function mountEditor(
    host: HTMLElement,
    fallback: () => HTMLElement,
    ports: EditsPorts,
    save: EditorPorts["save"],
) {
    return mountCardEditor(host, {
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
            const latest = data.sessions.find((row) => sameCard(row, session));
            if (!latest || !ports.canAdjust(latest))
                throw new Error("当前会话无法编辑，请关闭并刷新。");
            return latest;
        },
        closed(session) {
            ports.render();
            void ports.load();
            const root = host.getRootNode() as ShadowRoot | Document;
            const row = Array.from(root.querySelectorAll<HTMLElement>(".card")).find(
                (node) => node.getAttribute("data-id") === session.id,
            );
            const button = row?.querySelector<HTMLButtonElement>(
                '[data-action="adjust"]:not(:disabled)',
            );
            (button || fallback()).focus({ preventScroll: true });
        },
    });
}

export function mountBoardEdits(host: HTMLElement, fallback: () => HTMLElement, ports: EditsPorts) {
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
    const editor = mountEditor(host, fallback, ports, save);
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
            editor.open(session, states, state);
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
        unmount: editor.unmount,
    };
}
