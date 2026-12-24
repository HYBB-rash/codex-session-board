import { computed, nextTick, onBeforeUnmount, onUpdated, type Ref, shallowRef } from "vue";
import { common } from "../../../i18n/common";
import { type LiveText, readText } from "../../../i18n/core";
import { displayDiagnostic } from "../../../i18n/diagnostics";
import { scopeText } from "../../../i18n/scope";
import { sidebarInfo } from "../../../i18n/sidebar";
import { sidebarDetached } from "../../../sidebar/contract";
import { type BoardSession, cloudSourceLabels, sessionDate, sessionTitle } from "../../session";
import { validTime } from "../../sorting";

export function sessionName(card: BoardSession) {
    return card.titleFromPreview ? common("unnamed") : sessionTitle(card);
}

export function sessionOrigin(card: BoardSession) {
    if (card.cloudSource) return cloudSourceLabels[card.cloudSource];
    return ["Codex", card.hostId === "local" ? scopeText("local") : card.hostLabel]
        .filter(Boolean)
        .join(" · ");
}

type Details = {
    card: BoardSession;
    stateLabel: string;
    project: string;
    blocked?: LiveText | undefined;
};

function TaskFacts({ card, stateLabel, project, blocked }: Details) {
    const updated = validTime(card.updatedAt) && card.updatedAt;
    const execution = card.cloudStatus || card.codexStatus;
    return (
        <>
            <strong>{sessionName(card)}</strong>
            <div class="task-meta" data-host={card.hostId}>
                {sessionOrigin(card)} · {project}
            </div>
            <dl>
                <dt>{sidebarInfo("state")}</dt>
                <dd>{stateLabel}</dd>
                <dt>{sidebarInfo("execution")}</dt>
                <dd data-task-execution="">
                    {execution ? displayDiagnostic(execution) : sidebarInfo("unknown")}
                </dd>
                {updated && (
                    <>
                        <dt>{sidebarInfo("updated")}</dt>
                        <dd>
                            <time datetime={new Date(updated * 1000).toISOString()}>
                                {sessionDate(updated)}
                            </time>
                        </dd>
                    </>
                )}
                {card.note && (
                    <>
                        <dt>{sidebarInfo("note")}</dt>
                        <dd data-task-note="">{card.note}</dd>
                    </>
                )}
                {card.deferReason && (
                    <>
                        <dt>{sidebarInfo("deferred")}</dt>
                        <dd data-task-reason="">{card.deferReason}</dd>
                    </>
                )}
                {blocked && (
                    <>
                        <dt>{sidebarInfo("blocked")}</dt>
                        <dd>{displayDiagnostic(readText(blocked))}</dd>
                    </>
                )}
            </dl>
        </>
    );
}

function place(tip: HTMLElement, anchor: HTMLElement) {
    const icon = anchor.getBoundingClientRect();
    const edge = (anchor.getRootNode() as ShadowRoot).host
        .closest("aside")
        ?.getBoundingClientRect();
    const right = (edge?.right ?? icon.right) + 6;
    const left = icon.left - tip.offsetWidth - 8;
    const x = right + tip.offsetWidth <= innerWidth - 8 ? right : left;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, Math.min(icon.top - 10, innerHeight - tip.offsetHeight - 8))}px`;
}

export function useTaskInfo(
    tip: Readonly<Ref<HTMLElement | null>>,
    lookup: (card: BoardSession) => Details | undefined,
) {
    let timer: number | undefined;
    let anchor: HTMLElement | undefined;
    const target = shallowRef<BoardSession>();
    const details = computed(() => target.value && lookup(target.value));
    let events: AbortController | undefined;
    function close() {
        events?.abort();
        events = undefined;
        window.clearTimeout(timer);
        anchor?.removeAttribute("aria-describedby");
        anchor = undefined;
        target.value = undefined;
        if (tip.value?.matches(":popover-open")) tip.value.hidePopover();
    }
    function show() {
        const el = tip.value;
        if (
            !anchor?.isConnected ||
            !el ||
            !details.value ||
            !anchor.checkVisibility({ visibilityProperty: true })
        )
            return close();
        if (!el.matches(":popover-open")) el.showPopover();
        anchor.setAttribute("aria-describedby", el.id);
        place(el, anchor);
    }
    function request(card: BoardSession, event: Event) {
        const button = event.currentTarget as HTMLElement;
        const hover = event instanceof PointerEvent && event.type === "pointermove";
        if (hover && (button === anchor || event.buttons || event.pointerType === "touch")) return;
        if (event.type === "focus" && !button.matches(":focus-visible")) return;
        close();
        anchor = button;
        events = new AbortController();
        listen(events.signal);
        const open = () => {
            target.value = card;
            void nextTick(show);
        };
        if (hover) timer = window.setTimeout(open, 250);
        else open();
    }
    function key(event: KeyboardEvent) {
        if (!anchor || event.isComposing) return;
        if (event.key === "Escape") close();
        else if (
            event.composedPath().includes(anchor) &&
            ["PageDown", "PageUp"].includes(event.key)
        ) {
            event.preventDefault();
            tip.value?.scrollBy(0, (event.key === "PageUp" ? -1 : 1) * tip.value.clientHeight);
        }
    }
    function listen(signal: AbortSignal) {
        const options = { capture: true, signal };
        window.addEventListener(
            "scroll",
            (event) => {
                if (event.target !== tip.value) close();
            },
            options,
        );
        const root = tip.value?.getRootNode();
        if (root instanceof ShadowRoot) root.host.addEventListener(sidebarDetached, close, options);
        window.addEventListener("resize", close, options);
        window.addEventListener("blur", close, { signal });
        window.addEventListener("keydown", key, options);
        window.addEventListener("dragstart", close, options);
        window.addEventListener("pointerdown", close, options);
    }
    onUpdated(() => {
        if (anchor && !anchor.isConnected) close();
        else if (target.value) show();
    });
    onBeforeUnmount(close);
    const Info = () => details.value && <TaskFacts {...details.value} />;
    return { Info, request, close };
}
