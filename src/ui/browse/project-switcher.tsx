import { computed, defineComponent, shallowRef, watch } from "vue";
import { common } from "../../i18n/common";
import { formatList, formatNumber } from "../../i18n/core";
import { projectText } from "../../i18n/scope";
import { type Choice, Selection } from "../shared/selection";
import { type Attention, dailyProject } from "./attention";
import type { BoardFilters } from "./filters";
import { BoardIcon } from "./icon";
import { projectSearch } from "./project-choices";

const recent = {
    id: "recent",
    get name() {
        return projectText("recent");
    },
};
const projects = {
    id: "projects",
    get name() {
        return projectText("all");
    },
};
const order = new Intl.Collator("zh-CN", { numeric: true });

function attentionLabel(counts?: Attention) {
    return formatList(
        [
            counts?.review && projectText("review", { count: counts.review }),
            counts?.blocked && projectText("blocked", { count: counts.blocked }),
        ].filter((text): text is string => typeof text === "string"),
    );
}

function Counts({ counts }: { counts: Attention | undefined }) {
    if (!counts?.review && !counts?.blocked) return null;
    return (
        <span class="attention-counts" aria-hidden="true">
            {counts.review > 0 && (
                <span class="review" title={projectText("review", { count: counts.review })}>
                    {formatNumber(counts.review)}
                </span>
            )}
            {counts.blocked > 0 && (
                <span class="blocked" title={projectText("blocked", { count: counts.blocked })}>
                    {formatNumber(counts.blocked)}
                </span>
            )}
        </span>
    );
}

export const GlobalAttention = defineComponent(
    ({ filters }: { filters: BoardFilters }) => {
        const { view, state } = filters;
        const button = shallowRef<HTMLButtonElement>();
        const counts = computed(() => view.attention?.outside(state.project));
        const present = computed(() => Boolean(counts.value?.review || counts.value?.blocked));
        watch(present, (value) => {
            if (!value && button.value?.matches(":focus")) {
                const header = button.value.closest("#board-filters");
                header
                    ?.querySelector<HTMLElement>("#project-filter")
                    ?.focus({ preventScroll: true });
            }
        });
        return () => {
            if (!present.value) return null;
            const hint = projectText("outside", { counts: attentionLabel(counts.value) });
            return (
                <button
                    id="other-attention"
                    ref={button}
                    class="quiet"
                    type="button"
                    title={hint}
                    aria-label={hint}
                    disabled={view.locked}
                    onClick={filters.showActiveSession}>
                    <Counts counts={counts.value} />
                </button>
            );
        };
    },
    { props: ["filters"] },
);

function sortedProjects(items: Choice[], visits: readonly string[]): Choice[] {
    const others = items.filter(({ group }) => group);
    const byId = new Map(others.map((item) => [item.id, item]));
    const visited = visits.flatMap((id) => {
        const item = byId.get(id);
        return item ? [{ ...item, section: recent }] : [];
    });
    const remaining = others.filter((item) => !visits.includes(item.id));
    remaining.sort(
        (a, b) =>
            order.compare(a.group?.id ?? "", b.group?.id ?? "") ||
            order.compare(a.orderName ?? a.name, b.orderName ?? b.name) ||
            order.compare(a.id, b.id),
    );
    return [
        ...items.filter(({ group }) => !group),
        ...visited,
        ...remaining.map((item) => ({ ...item, section: projects })),
    ];
}

function projectDetail(item: Choice) {
    const description = item.description ?? "";
    const path = description.split(" · ").at(-1) ?? "";
    const end = path.replace(/[/]+$/u, "").split(/[/]/u);
    if (end.length < 3) return description;
    if (end.at(-1) === item.name) end.pop();
    return end.length > 3 ? `…/${end.slice(-3).join("/")}` : end.join("/");
}

function projectLabel(item: Choice) {
    return JSON.stringify([item.group?.name, item.name]);
}

interface ProjectProps {
    filters: BoardFilters;
    manage(): void;
}

export const ProjectSwitcher = defineComponent(
    ({ filters, manage }: ProjectProps) => {
        const { view, state } = filters;
        const positions = shallowRef<Pick<Choice, "id" | "section">[]>();
        const ordered = computed(() => sortedProjects(view.projects, view.recent));
        const duplicates = computed(() => {
            const names = new Set<string>();
            const repeated = new Set<string>();
            for (const project of view.projects) {
                const label = projectLabel(project);
                if (names.has(label)) repeated.add(label);
                names.add(label);
            }
            return repeated;
        });
        function expand(open: boolean) {
            positions.value = open
                ? ordered.value.map(({ id, section }) => ({ id, ...(section && { section }) }))
                : undefined;
        }
        watch(ordered, (items) => {
            if (!positions.value) return;
            const fixed = new Set(positions.value.map((item) => item.id));
            const added = items.filter((item) => !fixed.has(item.id));
            if (added.length)
                positions.value = [
                    ...positions.value,
                    ...added.map(({ id }) => ({ id, section: projects })),
                ];
        });
        const choices = computed(() => {
            const order = positions.value;
            const options = ordered.value;
            const live = new Map(options.map((item) => [item.id, item]));
            const rows =
                order?.map(({ id, section }, index) => ({
                    ...(live.get(id) ?? {
                        id: `removed:${index}`,
                        name: projectText("unavailable"),
                        disabled: true,
                    }),
                    ...(section && { section }),
                })) ?? options;
            return rows.map((item) => ({
                ...item,
                annotation: attentionLabel(view.attention?.counts.get(item.id)),
            }));
        });
        function ProjectOption({ item }: { item: Choice }) {
            const icon = item.id === "all" ? "all" : item.id === dailyProject ? "daily" : "project";
            const count = view.attention?.counts.get(item.id);
            const hint = [item.name, item.group?.name, item.description, item.annotation]
                .filter(Boolean)
                .join(" · ");
            return (
                <span class="project-choice" title={hint}>
                    <BoardIcon name={icon} />
                    <span class="project-name">
                        <span>{item.name}</span>
                        {duplicates.value.has(projectLabel(item)) && (
                            <span class="dropdown-description">{projectDetail(item)}</span>
                        )}
                    </span>
                    {item.group && <span class="project-owner">{item.group.name}</span>}
                    <Counts counts={count} />
                </span>
            );
        }

        return () => (
            <Selection
                id="project-filter"
                label={projectText("switch")}
                options={choices.value}
                selected={state.project}
                search={projectSearch()}
                align="start"
                disabled={view.locked}
                footer={{
                    id: "manage-projects",
                    name: projectText("manage"),
                    controls: "project-manager",
                    activate: manage,
                }}
                reselect={true}
                onChoose={filters.selectProject}
                onExpand={expand}
                v-slots={{
                    value: (item?: Choice) => item?.name ?? common("allSessions"),
                    option: (item: Choice) => <ProjectOption item={item} />,
                    footer: () => <BoardIcon name="manage" />,
                }}
            />
        );
    },
    { props: ["filters", "manage"] },
);
