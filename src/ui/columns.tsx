import { render } from "vue";
import type { LiveText } from "../i18n/core";
import type { createBoardArchive } from "./archive/controls";
import { createCardDrag } from "./drag";
import type { CardField, EditorPorts } from "./edit/edits";
import type { createTitleEdits } from "./edit/title-edits";
import { type BoardElements, createBoardLayout } from "./layout";
import { createReadingOrder } from "./reading-order";
import BoardColumns from "./SessionColumns.vue";
import { type BoardSession, cardSelector } from "./session";
import type { ProjectTag } from "./shared/card/details";
import type { groupSessionColumns, SortMenuProps } from "./sorting";

export interface BoardModel {
    archiveChanges: ReadonlyMap<
        string,
        { readonly archived: boolean; readonly session: BoardSession }
    >;
    columns: ReturnType<typeof groupSessionColumns>["columns"];
    recovering: ReadonlySet<string>;
    hiddenColumn: string | undefined;
    runningFold: { remaining: number; expanded: boolean; toggle(): void } | undefined;
    unplaced: BoardSession[];
    summaryCount: number;
    searching: boolean;
    busy: boolean;
    selectedId: string | undefined;
    savingSessionId: string | undefined;
    stale: boolean;
    allProjects: boolean;
    allHosts: boolean;
    allSources: boolean;
}

export interface BoardDependencies {
    signal: AbortSignal;
    canSort: SortMenuProps["canChange"];
    saveSort: SortMenuProps["save"];
    date: (value: number) => string;
    project: (session: BoardSession) => ProjectTag;
    actions: ReturnType<typeof createBoardArchive>["cardActions"];
    currentMove: (session: BoardSession) => boolean;
    canAssign: (session: BoardSession) => boolean;
    nativeConversation: boolean;
    copySessionLink?: (id: string) => void;
    sessionLinkCopied?: (id: string, url: string) => boolean;
    openCard: (session: BoardSession, focus?: boolean, origin?: HTMLElement) => void;
    reason: EditorPorts["reason"];
    titles?: ReturnType<typeof createTitleEdits> | undefined;
    edit: (session: BoardSession, field: CardField) => void;
    assign: (session: BoardSession) => void;
    archive: ReturnType<typeof createBoardArchive>["click"];
    pressArchive: ReturnType<typeof createBoardArchive>["press"];
    restorePlacement: (id: string) => void;
    editorOpen: () => boolean;
    refresh: () => void;
    announce: (message: LiveText, error?: boolean) => void;
    move: (session: BoardSession, state: string | null) => Promise<void>;
}

export type BoardControls = BoardDependencies & { drag: ReturnType<typeof createCardDrag> };

export function mountBoard(elements: BoardElements, dependencies: BoardDependencies) {
    const { viewport } = elements;
    const moving = new WeakSet<Element>();
    const reading = createReadingOrder(viewport, dependencies);
    const layout = createBoardLayout(elements, moving, dependencies.signal);
    const drag = createCardDrag(viewport, dependencies);
    const controls: BoardControls = {
        ...dependencies,
        drag,
        async move(session, state) {
            const trigger = viewport.querySelector(`${cardSelector(session.id)} .card-more:focus`);
            if (!trigger) return dependencies.move(session, state);
            moving.add(trigger);
            try {
                await dependencies.move(session, state);
            } finally {
                moving.delete(trigger);
            }
        },
    };
    return {
        drag,
        revealMatches: layout.revealMatches,
        unmount() {
            layout.dispose();
            render(null, viewport);
        },
        update(model: BoardModel, resetState?: string | null) {
            const frame = reading(model, resetState);
            layout.update(
                frame,
                () =>
                    render(
                        <BoardColumns
                            model={frame.model}
                            dependencies={controls}
                            layout={layout}
                        />,
                        viewport,
                    ),
                resetState,
            );
        },
    };
}
