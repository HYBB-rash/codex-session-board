import { common } from "../../i18n/common";
import { languageGroup } from "../language";
import { type MenuGroup, OptionsMenu } from "../shared/command-menu";
import type { BoardFilters } from "./filters";
import { BoardIcon } from "./icon";

type Visibility = { enabled(): boolean; toggle(): void; revealMatches(): void };

export function BoardControls({
    filters,
    visibility,
}: {
    filters: BoardFilters;
    visibility?: Visibility | undefined;
}) {
    const { view, state } = filters;
    const filtered = state.host !== "all" || state.source !== "all";
    const hidden = visibility?.enabled();
    return (
        <>
            <button
                id="filter-toggle"
                class="quiet"
                type="button"
                aria-label="搜索会话"
                title={state.search ? "关闭搜索" : "搜索会话"}
                aria-controls="search"
                aria-pressed={state.search}
                disabled={view.locked}
                onClick={filters.toggle}>
                <BoardIcon name={state.search ? "close" : "search"} />
            </button>
            <OptionsMenu
                id="filters-open"
                label="筛选"
                disabled={view.locked}
                data-active={filtered || undefined}
                groups={filters.filterGroups()}>
                <BoardIcon name="filter" /> <span class="action-label">筛选</span>
            </OptionsMenu>
            <OptionsMenu
                id="view-open"
                label={common("view")}
                disabled={view.locked}
                data-active={hidden || state.history === "cached" || undefined}
                groups={[...filters.viewGroups(), languageGroup()]}
                action={
                    visibility && {
                        id: "in-progress-visibility",
                        name: common(hidden ? "showRunning" : "hideRunning"),
                        execute: () => visibility.toggle(),
                    }
                }>
                <BoardIcon name="view" /> <span class="action-label">{common("view")}</span>
            </OptionsMenu>
        </>
    );
}

function FilterChip({ group, locked }: { group: MenuGroup; locked: boolean }) {
    const first = group.options[0];
    const current = group.options.find((item) => item.id === group.selected);
    if (!current || !first || current.id === first.id) return null;
    const clear = (event: MouseEvent) => {
        const root = (event.currentTarget as HTMLElement).getRootNode() as ShadowRoot | Document;
        group.choose(first.id);
        root.getElementById(group.id === "history-filter" ? "view-open" : "filters-open")?.focus({
            preventScroll: true,
        });
    };
    return (
        <button
            type="button"
            class="filter-chip"
            disabled={locked}
            aria-label={`清除${group.label}筛选，${current.name}`}
            title={`${group.label} · ${current.name}`}
            onClick={clear}>
            <span>{current.name}</span>
            <BoardIcon name="close" />
        </button>
    );
}

export function ActiveFilters({
    filters,
    visibility,
}: {
    filters: BoardFilters;
    visibility: Visibility;
}) {
    const { state, view } = filters;
    const count = view.matching.length + view.summaries.length;
    const hiddenMatches =
        filters.searching() && visibility.enabled()
            ? view.matching.filter((card) => card.state === "in_progress").length
            : 0;
    const partial =
        filters.cloudSearch() && view.cloudActiveStatus && view.cloudActiveStatus !== "complete";
    const collapsed =
        !state.search &&
        state.host === "all" &&
        state.source === "all" &&
        state.history === "active";
    return (
        <div class="active-filters wrap-row" hidden={collapsed}>
            <div class="session-search" hidden={!state.search}>
                <input
                    id="search"
                    type="search"
                    placeholder={
                        state.project === "all" ? "搜索会话、项目或路径…" : "在当前范围搜索…"
                    }
                    aria-label="搜索会话、项目名称或路径"
                    ref={filters.searchInput}
                    value={state.query}
                    disabled={view.locked}
                    onInput={(event) =>
                        filters.search((event.currentTarget as HTMLInputElement).value)
                    }
                />
            </div>
            {state.search && state.project !== "all" && (
                <button
                    class="quiet"
                    type="button"
                    disabled={view.locked}
                    id="search-all-projects"
                    onClick={filters.searchAllProjects}>
                    搜索所有项目
                </button>
            )}
            {[...filters.filterGroups(), ...filters.viewGroups()].map((group) => (
                <FilterChip key={group.id} group={group} locked={view.locked} />
            ))}
            {filters.cloudSearch() && view.cloudActiveStatus === "more" && (
                <button
                    id="cloud-active-more"
                    class="quiet"
                    type="button"
                    disabled={view.locked || filters.loadingCloud.value}
                    onClick={filters.loadOlderCloudPage}>
                    {filters.loadingCloud.value
                        ? "正在读取 ChatGPT 会话…"
                        : "加载更多 ChatGPT 会话"}
                </button>
            )}
            <span
                id="count"
                hidden={!filters.searching() || !count}
                title={`${partial ? "当前主机已读取" : "当前主机范围共"} ${view.total} 条`}
                class="count">{`${partial ? "已读取的会话中" : ""}找到 ${count} 条`}</span>
            {hiddenMatches > 0 && (
                <button
                    class="filter-chip"
                    id="reveal-running"
                    title="仅在本次搜索中显示进行中会话"
                    type="button"
                    disabled={view.locked}
                    onClick={visibility.revealMatches}>
                    临时显示进行中
                    {hiddenMatches < count ? `（${hiddenMatches}）` : ""}
                </button>
            )}
        </div>
    );
}
