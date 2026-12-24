import {
    type ButtonHTMLAttributes,
    computed,
    defineComponent,
    onBeforeUpdate,
    onUpdated,
    type Ref,
    ref,
    type SetupContext,
    type Slot,
    useId,
    watch,
} from "vue";
import { dropdown } from "../../i18n/dropdown";
import {
    DropdownArrow,
    DropdownPanel,
    isComposing,
    nextOption,
    usePositionedMenu,
} from "./positioned-menu";
import { choiceDomId, SearchInput, searchChoices } from "./selection-search";
import { SelectionValidity } from "./selection-validity";

export interface Choice<Value extends string = string> {
    id: Value;
    name: string;
    orderName?: string;
    keywords?: string;
    description?: string;
    group?: { id: string; name: string };
    section?: { id: string; name: string };
    annotation?: string;
    disabled?: boolean;
}

type SelectionProps<Value extends string> = Pick<
    ButtonHTMLAttributes,
    "id" | "class" | "hidden"
> & {
    options: readonly Choice<Value>[];
    selected: NoInfer<Value> | null;
    label: string;
    placeholder?: string;
    search?: string;
    disabled?: boolean;
    required?: boolean;
    onChoose: (id: Value) => void;
    reselect?: boolean;
    align?: "start" | "end";
    onExpand?: (open: boolean) => void;
    footer?: { id: string; name: string; controls: string; activate(): void };
};

export const Selection = defineComponent(
    <Value extends string>(props: SelectionProps<Value>, { attrs, slots }: SetupContext) => {
        const trigger = ref<HTMLButtonElement>();
        const panel = usePositionedMenu(trigger, props.align);
        const footer = ref<HTMLButtonElement>();
        const id = useId();
        const listId = `${id}-choices`;
        const query = ref("");
        const highlighted = ref<Value>();
        const invalid = ref(false);
        const selected = computed(() =>
            props.options.find((option) => option.id === props.selected),
        );
        const visible = computed(() => searchChoices(props.options, query.value));
        const enabled = computed(() => visible.value.filter((option) => !option.disabled));
        const valid = computed(() => Boolean(selected.value && !selected.value.disabled));
        watch(valid, (value) => {
            if (value) invalid.value = false;
        });
        watch(
            () => props.disabled,
            (disabled) => {
                if (disabled && panel.expanded.value) panel.close(false);
            },
        );
        useChoiceFocus(panel, props, enabled, highlighted);
        watch(
            panel.expanded,
            (open) => {
                props.onExpand?.(open);
                if (open) return;
                query.value = "";
                highlighted.value = undefined;
            },
            { flush: "sync" },
        );

        function open() {
            query.value = "";
            highlighted.value = undefined;
            panel.show(props.search ? "input" : '[aria-selected="true"]:not(:disabled)');
            if (props.search) panel.menu.value?.querySelector(".dropdown-list")?.scrollTo(0, 0);
        }
        function choose(value: Value) {
            if (
                !panel.expanded.value ||
                props.disabled ||
                !enabled.value.some((item) => item.id === value)
            )
                return;
            panel.close();
            if (value !== props.selected || props.reselect) props.onChoose(value);
        }
        function tabWithinPanel(event: KeyboardEvent) {
            if (!footer.value || event.key !== "Tab") return false;
            const fromFooter = event.target === footer.value;
            if (event.shiftKey !== fromFooter) return false;
            event.preventDefault();
            if (fromFooter) panel.menu.value?.querySelector("input")?.focus();
            else footer.value.focus();
            return true;
        }
        function searchKey(event: KeyboardEvent) {
            if (isComposing(event) || tabWithinPanel(event)) return;
            if (panel.dismiss(event) || event.target === footer.value) return;
            if (event.key === "Enter") {
                event.preventDefault();
                if (highlighted.value !== undefined) choose(highlighted.value);
                return;
            }
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            moveHighlight(event);
        }
        function moveHighlight(event: KeyboardEvent) {
            const options = enabled.value;
            const next = nextOption(
                options,
                options.findIndex((item) => item.id === highlighted.value),
                event.key,
            );
            if (!next) return;
            event.preventDefault();
            highlighted.value = next.id;
            panel.menu.value
                ?.querySelector(`[id="${CSS.escape(choiceDomId(id, next.id))}"]`)
                ?.scrollIntoView({ block: "nearest" });
        }

        const label = computed(() => selectionLabel(selected.value, props.placeholder));
        const title = computed(() =>
            [label.value, selected.value?.description].filter(Boolean).join(" · "),
        );
        const popup = computed(() =>
            props.search
                ? {
                      id,
                      kind: "dialog" as const,
                      class: "dropdown-search-panel",
                      bindings: { ...panel.menuBindings, onKeydown: searchKey },
                  }
                : { id: listId, kind: "listbox" as const, bindings: panel.menuBindings },
        );

        return () => {
            const { option, value: renderValue, footer: renderFooter } = slots;
            const search = props.search;
            const value = label.value;
            const surface = popup.value;
            const list = (
                <ChoiceList
                    id={listId}
                    optionPrefix={id}
                    content={option}
                    label={props.label}
                    options={visible.value}
                    selected={props.selected}
                    highlighted={highlighted.value}
                    searched={Boolean(search)}
                    choose={choose}
                />
            );
            return (
                <>
                    <button
                        {...attrs}
                        {...panel.triggerBindings(surface.id, open, surface.kind)}
                        ref={trigger}
                        class={["dropdown-trigger", attrs.class]}
                        type="button"
                        disabled={Boolean(props.disabled)}
                        data-value={props.selected ?? ""}
                        data-unavailable={selected.value?.disabled || undefined}
                        aria-label={dropdown("selection", { label: props.label, value })}
                        title={title.value}
                        aria-invalid={invalid.value || undefined}
                        aria-describedby={invalid.value ? `${id}-error` : undefined}>
                        <span class="dropdown-value">{renderValue?.(selected.value) ?? value}</span>
                        <DropdownArrow />
                    </button>
                    <SelectionValidity
                        id={id}
                        label={props.label}
                        required={Boolean(props.required)}
                        disabled={Boolean(props.disabled)}
                        valid={valid.value}
                        invalid={invalid.value}
                        onInvalid={() => {
                            invalid.value = true;
                            trigger.value?.focus();
                        }}
                    />
                    <DropdownPanel
                        bindings={surface.bindings}
                        id={surface.id}
                        label={props.label}
                        kind={surface.kind}
                        extraClass={surface.class}>
                        {search && (
                            <SearchInput
                                id={id}
                                listId={listId}
                                prompt={search}
                                query={query.value}
                                expanded={panel.expanded.value}
                                highlighted={highlighted.value}
                                change={(value) => {
                                    query.value = value;
                                }}
                            />
                        )}
                        {list}
                        {!visible.value.length && (
                            <p class="dropdown-empty" role="status">
                                {query.value.trim() ? dropdown("noMatch") : dropdown("noChoices")}
                            </p>
                        )}
                        {props.footer && (
                            <button
                                ref={footer}
                                type="button"
                                id={props.footer.id}
                                class="dropdown-footer"
                                aria-haspopup="dialog"
                                aria-controls={props.footer.controls}
                                onClick={() => {
                                    if (props.disabled || !panel.expanded.value) return;
                                    panel.close();
                                    props.footer?.activate();
                                }}>
                                {renderFooter?.()}
                                {props.footer.name}
                            </button>
                        )}
                    </DropdownPanel>
                </>
            );
        };
    },
    {
        inheritAttrs: false,
        props: [
            "options",
            "selected",
            "label",
            "placeholder",
            "search",
            "disabled",
            "required",
            "onChoose",
            "reselect",
            "align",
            "onExpand",
            "footer",
        ],
    },
);

function selectionLabel(option: Choice | undefined, placeholder = dropdown("choose")) {
    return option ? [option.name, option.group?.name].filter(Boolean).join(" · ") : placeholder;
}

function useChoiceFocus<Value extends string>(
    panel: ReturnType<typeof usePositionedMenu>,
    props: SelectionProps<Value>,
    enabled: Readonly<Ref<readonly Choice<Value>[]>>,
    highlighted: Ref<Value | undefined>,
) {
    const active = () =>
        (panel.menu.value?.getRootNode() as ShadowRoot | Document | undefined)?.activeElement;
    let focused: string | null | undefined;
    onBeforeUpdate(() => {
        focused = (active() as HTMLElement | undefined)?.getAttribute("data-option-id");
    });
    onUpdated(() => {
        if (!panel.expanded.value || focused == null) return;
        const rows = [
            ...(panel.menu.value?.querySelectorAll<HTMLButtonElement>("[data-choice]:enabled") ??
                []),
        ];
        const next =
            rows.find((row) => row.getAttribute("data-option-id") === focused) ??
            rows.find((row) => row.getAttribute("data-option-id") === props.selected) ??
            rows[0];
        if (next !== active()) (next ?? panel.menu.value)?.focus({ preventScroll: true });
    });
    watch(enabled, (options) => {
        if (!options.some(({ id }) => id === highlighted.value)) highlighted.value = undefined;
    });
}

function ChoiceList<Value extends string>({
    id,
    optionPrefix,
    content,
    label,
    options,
    selected,
    highlighted,
    searched,
    choose,
}: {
    id: string;
    optionPrefix: string;
    content: Slot | undefined;
    label: string;
    options: readonly Choice<Value>[];
    selected: Value | null;
    highlighted: Value | undefined;
    searched: boolean;
    choose(value: Value): void;
}) {
    const groups = new Map<string | undefined, Choice<Value>[]>();
    for (const option of options) {
        const key = (option.section ?? option.group)?.id;
        const group = groups.get(key) ?? [];
        group.push(option);
        groups.set(key, group);
    }
    return (
        <div
            class="dropdown-list"
            id={searched ? id : undefined}
            {...(searched ? { role: "listbox", "aria-label": label } : { role: "presentation" })}>
            {[...groups.values()].map((items) => {
                const group = items[0]?.section ?? items[0]?.group;
                return (
                    <div
                        class="dropdown-group"
                        key={group?.id ?? ""}
                        {...(group
                            ? { role: "group", "aria-label": group.name }
                            : { role: "presentation" })}>
                        {group && (
                            <div class="dropdown-group-label" aria-hidden="true">
                                {group.name}
                            </div>
                        )}
                        {items.map((item) => (
                            <ChoiceOption
                                key={item.id}
                                item={item}
                                content={content}
                                prefix={optionPrefix}
                                selected={selected === item.id}
                                highlighted={highlighted === item.id}
                                searched={searched}
                                choose={choose}
                            />
                        ))}
                    </div>
                );
            })}
        </div>
    );
}

function ChoiceOption<Value extends string>({
    item,
    content,
    prefix,
    selected,
    highlighted,
    searched,
    choose,
}: {
    item: Choice<Value>;
    content: Slot | undefined;
    prefix: string;
    selected: boolean;
    highlighted: boolean;
    searched: boolean;
    choose(id: Value): void;
}) {
    const common = {
        id: choiceDomId(prefix, item.id),
        class: "dropdown-option",
        "data-choice": "",
        "data-option-id": item.id,
        "data-highlighted": highlighted || undefined,
        "aria-selected": selected,
        "aria-label": [item.name, item.group?.name, item.description, item.annotation]
            .filter(Boolean)
            .join("，"),
        onClick: () => choose(item.id),
    };
    const name = content?.(item) ?? (
        <span>
            {item.name}
            {item.description && <span class="dropdown-description">{item.description}</span>}
        </span>
    );
    return searched ? (
        <button
            {...common}
            role="option"
            type="button"
            aria-disabled={item.disabled || undefined}
            tabindex={-1}
            onMousedown={(event) => event.preventDefault()}>
            {name}
        </button>
    ) : (
        <button
            {...common}
            role="option"
            type="button"
            tabindex={-1}
            disabled={Boolean(item.disabled)}>
            {name}
        </button>
    );
}
