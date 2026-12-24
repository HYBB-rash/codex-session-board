import { defineComponent, nextTick, onBeforeUnmount, shallowRef } from "vue";
import { emptyText } from "../../i18n/browse";
import type { startBoardPage } from "../controller";
import { dailyProject } from "./attention";
import { BoardIcon } from "./icon";

type Board = Pick<
    ReturnType<typeof startBoardPage>,
    | "filters"
    | "health"
    | "inProgressHidden"
    | "cloudLoading"
    | "cloudIssues"
    | "newTarget"
    | "busy"
>;

function connectionGap({ health, filters, cloudIssues }: Board) {
    if (health.view.unavailable) return health.view.unavailable;
    const codex =
        filters.includesCodex() && filters.state.history === "active" && health.view.incomplete;
    const work = filters.includesWork() && cloudIssues()?.length;
    if (work && !codex && filters.state.source !== "unknown") return emptyText("workGap");
    if (work || codex) return emptyText("gap");
    return "";
}

function emptyScope(board: Board) {
    const { filters } = board;
    const { state, searching, clearRestriction } = filters;
    if (filters.view.projectUnavailable)
        return {
            reason: "project-unavailable",
            icon: "project",
            trigger: "project-filter",
            title: emptyText("unknown"),
            label: emptyText("back"),
            run: filters.showActiveSession,
        } as const;
    if (searching())
        return {
            reason: "search",
            icon: "search",
            trigger: "search",
            title: state.project === "all" ? emptyText("noMatches") : emptyText("noMatchesHere"),
            label: emptyText("clear"),
            run: () => clearRestriction("search"),
        } as const;
    if (state.host !== "all" || state.source !== "all")
        return {
            reason: "filters",
            icon: "filter",
            trigger: "filters-open",
            title: emptyText("filtered"),
            label: emptyText("reset"),
            run: () => clearRestriction("filters"),
        } as const;
    if (state.history === "cached")
        return {
            reason: "history",
            icon: "recent",
            trigger: "view-open",
            title: emptyText("history"),
            label: emptyText("active"),
            run: () => clearRestriction("history"),
        } as const;
    return emptyDestination(board);
}

function emptyDestination({ filters, newTarget, busy }: Board) {
    if (filters.state.project === dailyProject)
        return {
            reason: "daily",
            icon: "daily",
            trigger: "project-filter",
            title: emptyText("daily"),
            hint: emptyText("explain"),
            label: emptyText("back"),
            run: filters.showActiveSession,
        } as const;
    if (filters.state.project !== "all")
        return {
            reason: "project",
            icon: "project",
            trigger: "project-filter",
            title: emptyText("project"),
            label: emptyText("back"),
            run: filters.showActiveSession,
        } as const;
    return {
        reason: "empty",
        icon: "all",
        trigger: "new-session",
        title: emptyText("none"),
        hint: emptyText("first"),
        label: emptyText("start"),
        run: newTarget.open,
        disabled: busy(),
    } as const;
}

function emptyContent(board: Board) {
    const { filters, health, inProgressHidden } = board;
    const { view } = filters;
    if (view.summaries.length) return;
    if (view.matching.length) {
        if (
            !inProgressHidden.enabled() ||
            filters.searching() ||
            view.matching.some((row) => row.state !== "in_progress")
        )
            return;
        return { reason: "hidden", title: emptyText("hidden") };
    }
    if (health.view.reading) return { reason: "reading", title: emptyText("reading") };
    const gap = connectionGap(board);
    if (gap)
        return {
            reason: "connection",
            icon: "disconnected",
            trigger: "health-more",
            title: gap,
            label: emptyText("details"),
            run: health.openDetails,
        } as const;
    if (
        filters.includesWork() &&
        (board.cloudLoading() || view.cloudActiveStatus === "loading" || filters.loadingCloud.value)
    )
        return { reason: "work-loading", title: emptyText("work") };
    return emptyScope(board);
}

function retainFocus(button: HTMLButtonElement, trigger: string) {
    const root = button.getRootNode() as Document | ShadowRoot;
    const target = root.getElementById(trigger);
    const dialogId =
        trigger === "new-session"
            ? "new-target"
            : trigger === "health-more"
              ? "health-details"
              : undefined;
    const modal = dialogId ? root.getElementById(dialogId) : null;
    const restore = () => {
        if (!target?.isConnected || modal?.hasAttribute("open")) return;
        if (document.activeElement === document.body || modal?.contains(root.activeElement))
            target.focus();
    };
    if (root.activeElement === button) void nextTick(restore);
    else if (modal instanceof HTMLDialogElement && modal.open)
        modal.addEventListener("close", restore, { once: true });
}

interface ActionProps {
    trigger: string;
    disabled: boolean;
    label: string;
    run(): void;
}

const EmptyAction = defineComponent(
    (props: ActionProps) => {
        const button = shallowRef<HTMLButtonElement>();
        onBeforeUnmount(() => {
            if (button.value) retainFocus(button.value, props.trigger);
        });
        return () => (
            <button ref={button} type="button" disabled={props.disabled} onClick={props.run}>
                {props.label}
            </button>
        );
    },
    { props: ["trigger", "disabled", "label", "run"] },
);

export function EmptyBoard({ board }: { board: Board }) {
    const content = emptyContent(board);
    if (!content) return null;
    return (
        <div class="board-empty" data-reason={content.reason}>
            {"icon" in content && <BoardIcon name={content.icon} />}
            <div role="status">
                {content.title}
                {"hint" in content && <p>{content.hint}</p>}
            </div>
            {content.run && (
                <EmptyAction
                    key={content.trigger}
                    trigger={content.trigger}
                    label={content.label}
                    disabled={"disabled" in content ? content.disabled : board.filters.view.locked}
                    run={content.run}
                />
            )}
        </div>
    );
}
