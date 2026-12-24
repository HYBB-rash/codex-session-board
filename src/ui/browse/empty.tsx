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
    if (work && !codex) return "部分 Work 会话尚未读取";
    if (work || codex) return "会话列表可能不完整";
    return "";
}

function emptyScope({ filters, newTarget, busy }: Board) {
    const { state, searching, clearRestriction } = filters;
    if (searching())
        return {
            icon: "search",
            title:
                state.project === "all" ? "已读取的会话中没有匹配项" : "当前范围内没有匹配的会话",
            label: "清空搜索",
            run: () => clearRestriction("search"),
        } as const;
    if (state.host !== "all" || state.source !== "all")
        return {
            icon: "filter",
            title: "没有符合筛选条件的会话",
            label: "清除筛选",
            run: () => clearRestriction("filters"),
        } as const;
    if (state.history === "cached")
        return {
            icon: "recent",
            title: "当前范围内没有历史缓存",
            label: "查看活动会话",
            run: () => clearRestriction("history"),
        } as const;
    if (state.project === dailyProject)
        return {
            icon: "daily",
            title: "这里暂时没有日常会话",
            hint: "不属于任何项目的会话会出现在这里。",
            label: "返回全部会话",
            run: filters.showActiveSession,
        } as const;
    if (state.project !== "all")
        return {
            icon: "project",
            title: "这个项目暂时没有活动会话",
            label: "返回全部会话",
            run: filters.showActiveSession,
        } as const;
    return {
        icon: "all",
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
            {"run" in content && (
                <button
                    type="button"
                    key={content.label}
                    disabled={"disabled" in content ? content.disabled : board.filters.view.locked}
                    onClick={content.run}>
                    {content.label}
                </button>
            )}
        </div>
    );
}
