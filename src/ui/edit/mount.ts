import { createApp } from "vue";
import { type BoardSession, sessionRevision } from "../session";
import CardEditor from "./SessionEditor.vue";

export interface EditorPorts {
    save: (
        session: BoardSession,
        state: string | null,
        note: string,
        deferReason?: string,
    ) => Promise<void>;
    refresh: (session: BoardSession) => Promise<BoardSession>;
    closed: (session: BoardSession) => void;
}

export function stateEdit(
    session: BoardSession,
    state: string | null,
    note?: string,
    deferReason?: string,
) {
    return { ...sessionRevision(session), state, note, deferReason };
}

interface EditorHandle {
    open: (session: BoardSession, states: Record<string, string>, state?: string) => void;
    unmount(): void;
}

export function mountCardEditor(host: HTMLElement, ports: EditorPorts): EditorHandle {
    const app = createApp(CardEditor, { ports });
    const editor = app.mount(host) as unknown as Omit<EditorHandle, "unmount">;
    return { open: editor.open, unmount: () => app.unmount() };
}
