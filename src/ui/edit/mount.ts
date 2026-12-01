import { createApp } from "vue";
import type { BoardSession } from "../session";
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
    { id, version, inputVersion, sectionVersion }: BoardSession,
    state: string | null,
    note?: string,
    deferReason?: string,
) {
    return { id, state, note, deferReason, version, inputVersion, sectionVersion };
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
