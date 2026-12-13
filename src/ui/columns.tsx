import { render } from "vue";
import type { BoardPriorityEdit } from "../extensions/priority-types.js";
import type { TodoCard } from "../extensions/todo/service.js";
import type { createBoardArchive } from "./archive/controls";
import { createCardDrag } from "./drag";
import { type BoardElements, createBoardLayout } from "./layout";
import BoardColumns from "./SessionColumns.vue";
import type { BoardSession } from "./session";
import type { ProjectTag } from "./shared/card/details";
import type { groupSessionColumns, SortMenuProps } from "./sorting";
import type { TodoColumnModel } from "./todos";

export interface BoardModel {
    columns: ReturnType<typeof groupSessionColumns>["columns"];
    recovering: ReadonlySet<string>;
    hiddenColumn: string | undefined;
    unread: boolean;
    unplaced: BoardSession[];
    searching: boolean;
    legacyMode: boolean;
    busy: boolean;
    selectedId: string | undefined;
    savingSessionId: string | undefined;
    todo: TodoColumnModel | undefined;
    sessionLinksStale?: boolean;
}

export interface BoardDependencies {
    canSort: SortMenuProps["canChange"];
    saveSort: SortMenuProps["save"];
    savePriority: (edit: BoardPriorityEdit) => Promise<string | undefined>;
    date: (value: number) => string;
    project: (session: BoardSession) => ProjectTag;
    actions: ReturnType<typeof createBoardArchive>["cardActions"];
    canAssign: (session: BoardSession) => boolean;
    nativeConversation: boolean;
    copySessionLink?: (id: string) => void;
    sessionLinkCopied?: (id: string, url: string) => boolean;
    openCard: (session: BoardSession, focus?: boolean, origin?: HTMLElement) => void;
    edit: (id: string, state?: string, session?: BoardSession) => void;
    assign: (session: BoardSession) => void;
    archive: (session: BoardSession) => void;
    restorePlacement: (id: string) => void;
    editorOpen: () => boolean;
    refresh: () => void;
    announce: (message: string, error?: boolean) => void;
    move: (session: BoardSession, state: string) => void;
    createTodo: (origin: HTMLElement) => void;
    editTodo: (card: TodoCard, origin: HTMLElement) => void;
    runTodo: (card: TodoCard) => void;
    deleteTodo: (card: TodoCard) => void;
}

export type BoardControls = BoardDependencies & { drag: ReturnType<typeof createCardDrag> };

export function mountBoard(elements: BoardElements, dependencies: BoardDependencies) {
    const { viewport } = elements;
    const layout = createBoardLayout(elements);
    const drag = createCardDrag(viewport, dependencies);
    const controls = { ...dependencies, drag };
    return {
        drag,
        unmount() {
            render(null, viewport);
        },
        update: (model: BoardModel, resetState?: string | null) =>
            layout.update(
                model,
                () =>
                    render(
                        <BoardColumns model={model} dependencies={controls} layout={layout} />,
                        viewport,
                    ),
                resetState,
            ),
    };
}
