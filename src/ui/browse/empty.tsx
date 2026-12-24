import { defineComponent, nextTick, onBeforeUnmount, shallowRef } from "vue";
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
    if (work && !codex && filters.state.source !== "unknown") return "部分 Work 会话尚未读取";
    if (work || codex) return "会话列表可能不完整";
    return "";
}

function emptyScope(board: Board) {
    const { filters } = board;
    const { state, searching, clearRestriction } = filters;
    if (filters.view.projectUnavailable)
        return {
            icon: "project",
            trigger: "project-filter",
            title: "暂时无法确认这个项目的会话",
            label: "返回全部会话",
            run: filters.showActiveSession,
        } as const;
    if (searching())
        return {
            icon: "search",
            trigger: "search",
            title:
                state.project === "all" ? "已读取的会话中没有匹配项" : "当前范围内没有匹配的会话",
            label: "清空搜索",
            run: () => clearRestriction("search"),
        } as const;
    if (state.host !== "all" || state.source !== "all")
        return {
            icon: "filter",
            trigger: "filters-open",
            title: "没有符合筛选条件的会话",
            label: "清除筛选",
            run: () => clearRestriction("filters"),
        } as const;
    if (state.history === "cached")
        return {
            icon: "recent",
            trigger: "view-open",
            title: "当前范围内没有历史缓存",
            label: "查看活动会话",
            run: () => clearRestriction("history"),
        } as const;
    return emptyDestination(board);
}

function emptyDestination({ filters, newTarget, busy }: Board) {
    if (filters.state.project === dailyProject)
        return {
            icon: "daily",
            trigger: "project-filter",
            title: "这里暂时没有日常会话",
            hint: "不属于任何项目的会话会出现在这里。",
            label: "返回全部会话",
            run: filters.showActiveSession,
        } as const;
    if (filters.state.project !== "all")
        return {
            icon: "project",
            trigger: "project-filter",
            title: "这个项目暂时没有活动会话",
            label: "返回全部会话",
            run: filters.showActiveSession,
        } as const;
    return {
        icon: "all",
        trigger: "new-session",
        title: "暂时没有可显示的会话",
        hint: "发送第一条消息后，在这里查看会话。",
        label: "＋ 新建会话",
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
        return { title: "进行中的会话已隐藏" };
    }
    if (health.view.reading) return { title: "正在读取会话…" };
    const gap = connectionGap(board);
    if (gap)
        return {
            icon: "disconnected",
            trigger: "health-more",
            title: gap,
            label: "查看连接详情",
            run: health.openDetails,
        } as const;
    if (
        filters.includesWork() &&
        (board.cloudLoading() || view.cloudActiveStatus === "loading" || filters.loadingCloud.value)
    )
        return { title: "正在读取 Work 会话…" };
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
        <div class="board-empty">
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
