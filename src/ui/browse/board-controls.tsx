import { browse } from "../../i18n/browse";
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
                aria-label={browse("search")}
                title={state.search ? browse("close") : browse("search")}
                aria-controls="search"
                aria-pressed={state.search}
                disabled={view.locked}
                onClick={filters.toggle}>
                <BoardIcon name={state.search ? "close" : "search"} />
            </button>
            <OptionsMenu
                id="filters-open"
                label={browse("filter")}
                disabled={view.locked}
                data-active={filtered || undefined}
                groups={filters.filterGroups()}>
                <BoardIcon name="filter" /> <span class="action-label">{browse("filter")}</span>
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
            aria-label={browse("clear", { label: group.label, name: current.name })}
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
                    placeholder={state.project === "all" ? browse("everywhere") : browse("within")}
                    aria-label={browse("describe")}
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
                    {browse("searchAll")}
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
                    {filters.loadingCloud.value ? browse("loading") : browse("more")}
                </button>
            )}
            <span
                id="count"
                data-count={count}
                data-total={view.total}
                data-partial={Boolean(partial)}
                hidden={!filters.searching() || !count}
                title={browse(partial ? "read" : "total", { count: view.total })}
                class="count">
                {browse(partial ? "partial" : "found", { count })}
            </span>
            {hiddenMatches > 0 && (
                <button
                    class="filter-chip"
                    id="reveal-running"
                    title={browse("reveal")}
                    type="button"
                    disabled={view.locked}
                    onClick={visibility.revealMatches}>
                    {hiddenMatches < count
                        ? browse("showCount", { count: hiddenMatches })
                        : browse("show")}
                </button>
            )}
        </div>
    );
}
