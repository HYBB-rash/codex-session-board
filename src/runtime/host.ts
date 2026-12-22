/// <reference lib="dom" />

import {
    boardNewConversation,
    routeAnchor,
    routeStatus,
    conversationScrim as SCRIM,
    stopRouteWatch,
    workspaceRouteChanged,
} from "../extensions/desktop/conversation-route.js";
import { renderedCloudPage } from "../extensions/desktop/main-conversation.js";
import { currentModeBinding } from "../extensions/desktop/mode-control.js";
import {
    productModeAttribute,
    type WindowModeSelection,
} from "../extensions/desktop/product-mode.js";
import type {
    ConversationTarget,
    LocalConversationTarget,
    NavigationEnd,
    NavigationLayout,
    OpenConversation,
} from "../navigation/contract.js";
import { decideInteraction, type Interaction } from "../navigation/interaction.js";
import type { SidebarTaskSurface } from "../sidebar/contract.js";
import { conversationActions, createShellIcon, labelShellButton } from "./conversation-actions.js";
import { bindInteractions, consume, containEscape, interactionState } from "./interactions.js";
import { createModeMenu } from "./mode-menu.js";
import { bindWorkspaceNavigation } from "./navigation-access.js";
import { parseUiPayload, type SidebarItemRegistration } from "./registry.js";
import { afterDelay, whileActive } from "./requests.js";
import {
    nativeModeControl,
    sidebarScroll,
    sidebarScrollMarker,
    taskSidebarSurface,
} from "./sidebar-tasks.js";

export interface UiHost {
    sidebarMounted(): boolean;
    canSwitchMode(): boolean;
    stop(): void;
}

export interface UiHostOptions {
    modeSelection?: WindowModeSelection;
    fetchState(): Promise<unknown>;
    subscribe(listener: (payload: unknown) => void, signal: AbortSignal): void;
    proof(stage: string, extra?: Record<string, unknown>): void;
    watchConversation?(target: ConversationTarget, id: string): Promise<unknown>;
    watchCloudTurn?(
        target: Extract<ConversationTarget, { cloud: true }>,
        surface: Element,
    ): (() => void) | undefined;
    watchWorkspace?(id: string, wide: boolean): Promise<unknown>;
    openTarget?(target: LocalConversationTarget, owner?: string): Promise<unknown>;
    mountTasks?(surface: SidebarTaskSurface, expand: (origin: HTMLElement) => void): () => void;
    mountPage?(
        id: string,
        panel: HTMLElement,
        layout: NavigationLayout,
        owner?: { readonly id: string },
    ): (() => void) | undefined;
}

const RAIL = "nav[data-app-navigation-rail]";
const DESTINATION = "[data-sidebar-destination]";
const WORKSPACE = "[data-app-shell-workspace]";
const MAIN_SURFACE = "[data-app-shell-main-surface]";
const ACTIVE_MAIN = `${WORKSPACE} ${MAIN_SURFACE}:not(${MAIN_SURFACE} *, [data-app-shell-active-page="false"] *)`;
const MAIN_LAYOUT = "[data-app-shell-main-content-layout]";
const MAIN_PANE = '[data-app-shell-focus-area="main"]';
const RIGHT_PANE = '[data-app-shell-focus-area="right-panel"]';
const TIMELINE_SCROLL = `[data-app-action-timeline-scroll]:not(${RIGHT_PANE} *)`;
const SUMMARY_TOGGLE = "[data-thread-summary-panel-toggle]";
const POPOVER_CONTENT = '[data-slot="popover-content"]';
const POPPER_WRAPPER = "[data-radix-popper-content-wrapper]";
const SUMMARY_CONTENT = '[data-pip-obstacle="thread-summary-panel-popover"]';
const SUMMARY_POPUP = `${POPOVER_CONTENT}:has(${SUMMARY_CONTENT})`;
type SummaryPlacement = "popover" | "inline";
const SUMMARY_INSET = 8;
const SUMMARY_SPACE = 300 + SUMMARY_INSET * 2;
const TAB_SPACE = 420;
const FULL_WIDTH_PANE = '[data-app-shell-right-panel-full-width="true"]';
const CONVERSATION_CONTENT = `:is([data-thread-find-target="conversation"], [data-thread-find-composer]):not(${RIGHT_PANE} *)`;
const DRAFT_COMPOSER = `.ProseMirror[contenteditable="true"]:not(${RIGHT_PANE} *)`;
const TITLEBAR = '[data-app-shell-titlebar]:not([data-app-shell-active-page="false"] *)';
const TITLEBAR_START = '[data-app-shell-header-slot="start"]';
const TITLEBAR_MAIN = "[data-app-shell-main-titlebar]";
const CONVERSATION_TITLEBAR = "data-codex-enhancer-conversation-titlebar";
const FLOATING_TITLEBAR = `[${CONVERSATION_TITLEBAR}]`;
const PAGE_SIDEBAR = "[data-app-shell-page-sidebar]";
const ITEM = "data-codex-enhancer-item";
const PAGE = "data-codex-enhancer-page";
const WIDE_BOARD = "data-codex-enhancer-wide-board";
const BOARD_COLLAPSE = "board-collapse";
const LOADING = "data-codex-enhancer-conversation-loading";
const NAVIGATION = `${RAIL}, ${DESTINATION}`;
const CONVERSATION_MARKERS = [
    "data-app-shell-workspace",
    "data-app-shell-active-page",
    "data-app-shell-main-surface",
    "data-app-shell-titlebar",
    "data-app-shell-header-slot",
];

interface Mount {
    parent: HTMLElement;
    sample: Element | null;
    kind: "row" | "rail";
}

interface ClampedReadingPosition {
    timeline: Element;
    floatingTop: number;
    expandedTop: number;
}

interface ConversationOverlay {
    style: HTMLStyleElement;
    scrim: HTMLButtonElement;
    titlebar: HTMLElement | null;
    background: HTMLElement | null;
    returnFocus: () => void;
    loading: HTMLElement | null;
    expanded: boolean;
    actions: ReturnType<typeof conversationActions> | null;
    opening?: AbortController;
    clampedReading?: ClampedReadingPosition;
    stopWatching?: () => void;
    closed?: () => void;
    end: NavigationEnd;
}

interface BoardDrawer {
    origin: HTMLElement;
    style: HTMLStyleElement;
    focus?: HTMLElement;
    restoreScroll?: () => void;
    stopWatching(): void;
}

interface HostedPage {
    id: string;
    panel: HTMLElement;
    workspace: ReturnType<typeof bindWorkspaceNavigation>;
    workspacePending?: Promise<void>;
    drawer?: BoardDrawer;
    background?: HTMLElement;
    conversation?: ConversationOverlay;
    unmount: (() => void) | undefined;
}

interface HostState {
    cover: ReturnType<typeof bindInteractions>;
    signal: AbortSignal;
    options: UiHostOptions;
    items: SidebarItemRegistration[];
    autoOpen: boolean;
    autoOpened: boolean;
    page?: HostedPage;
    parked?: HostedPage;
    modes?: ReturnType<typeof createModeMenu>;
    tasks?: ReturnType<typeof taskSidebarSurface>;
    applying: boolean;
    sawMount: boolean;
    reportedMissing: boolean;
}

function isElement(value: EventTarget | Node | null | undefined): value is Element {
    return value != null && typeof (value as Element).getAttribute === "function";
}

function isHtmlElement(value: EventTarget | Node | null | undefined): value is HTMLElement {
    return isElement(value) && "style" in value;
}

function shellFacts(host: HostState): Record<string, unknown> {
    return {
        rail: document.querySelectorAll(RAIL).length,
        destinations: document.querySelectorAll(DESTINATION).length,
        workspace: document.querySelectorAll(WORKSPACE).length,
        pageSidebar: document.querySelectorAll(PAGE_SIDEBAR).length,
        mounted: document.querySelectorAll(`[${ITEM}]`).length,
        activeId: host.page?.id ?? null,
    };
}

function reportFailure(host: HostState, error: unknown): void {
    host.options.proof("ui-items-failed", {
        error: error instanceof Error ? error.message : String(error),
    });
}

function visibleLabel(element: Element): string {
    const copy = element.cloneNode(true);
    if (!isHtmlElement(copy)) return "";
    for (const hidden of copy.querySelectorAll(".sr-only, [aria-hidden='true']")) hidden.remove();
    return copy.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function displayed(element: Element): boolean {
    return (
        element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible"
    );
}

function visible(element: Element): boolean {
    return displayed(element) && element.closest("[inert], [aria-hidden='true']") == null;
}

function firstVisible(selector: string, root: ParentNode = document) {
    return [...root.querySelectorAll(selector)].find(visible);
}

function chooseMount(): Mount | null {
    const labeled = [...document.querySelectorAll(DESTINATION)].find((element) => {
        return (
            element.closest(RAIL) == null &&
            element.parentElement != null &&
            visible(element) &&
            visibleLabel(element).length > 0
        );
    });
    if (labeled?.parentElement)
        return { parent: labeled.parentElement, sample: labeled, kind: "row" };
    const rail = firstVisible(RAIL);
    if (isHtmlElement(rail)) {
        const sample = firstVisible(DESTINATION, rail) ?? null;
        return { parent: rail, sample, kind: "rail" };
    }
    return null;
}

function dashboardIcon(): SVGElement {
    const svg = createShellIcon();
    function appendBox(left: string, top: string, height: string) {
        const shape = document.createElementNS(svg.namespaceURI, "rect");
        shape.setAttribute("x", left);
        shape.setAttribute("y", top);
        shape.setAttribute("width", "6");
        shape.setAttribute("height", height);
        shape.setAttribute("rx", "1");
        shape.setAttribute("fill", "none");
        shape.setAttribute("stroke", "currentColor");
        shape.setAttribute("stroke-width", "1.4");
        svg.append(shape);
    }
    appendBox("1", "1", "6");
    appendBox("9", "1", "14");
    appendBox("1", "9", "6");
    return svg;
}

function itemButton(
    host: HostState,
    item: SidebarItemRegistration,
    mount: Mount,
): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = mount.sample?.className ?? "";
    button.setAttribute(ITEM, item.id);
    labelShellButton(button, item.title);
    const glyph = document.createElement("span");
    glyph.setAttribute("aria-hidden", "true");
    glyph.style.display = "inline-flex";
    glyph.append(dashboardIcon());
    const label = document.createElement("span");
    label.textContent = item.title;
    if (mount.kind === "rail") label.className = "sr-only";
    button.append(glyph, label);
    button.addEventListener(
        "click",
        (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!allowed(host, "switch-mode")) return;
            if (host.page?.id === item.id) closePage(host);
            else openPage(host, item);
        },
        { signal: host.signal },
    );
    return button;
}

function ensureItem(host: HostState, item: SidebarItemRegistration, mount: Mount): void {
    const selector = `[${ITEM}="${CSS.escape(item.id)}"]`;
    const existing = mount.parent.querySelector(selector);
    if (existing != null && existing.tagName === "BUTTON") {
        existing.setAttribute("aria-current", host.page?.id === item.id ? "page" : "false");
        return;
    }
    const button = itemButton(host, item, mount);
    const anchor = [...mount.parent.querySelectorAll(DESTINATION)].findLast(visible);
    if (anchor != null) anchor.after(button);
    else mount.parent.append(button);
}

function opaqueColor(start: Element | null): string {
    let current = start;
    while (isHtmlElement(current)) {
        const color = getComputedStyle(current).backgroundColor;
        const match = /rgba?\(([^)]+)\)/.exec(color);
        const captured = match?.[1];
        if (captured != null) {
            const parts = captured.split(",").map((part) => Number(part.trim()));
            const alpha = parts.length === 4 ? parts[3] : 1;
            if (alpha != null && alpha > 0.9) return color;
        }
        current = current.parentElement;
    }
    return "Canvas";
}

function isSidebarInWorkspace(rect: DOMRect, workspace: DOMRect): boolean {
    return !(
        rect.width < 8 ||
        rect.height < 40 ||
        rect.width > workspace.width * 0.7 ||
        rect.right <= workspace.left + 1 ||
        rect.left >= workspace.right - 1 ||
        rect.left > workspace.left + workspace.width * 0.75
    );
}

function contentBox(wide = false): DOMRect | null {
    const workspace = document.querySelector(WORKSPACE);
    if (!isHtmlElement(workspace)) return null;
    const bounds = workspace.getBoundingClientRect();
    if (wide) return bounds;
    let left = bounds.left;
    for (const selector of [RAIL, PAGE_SIDEBAR, sidebarScroll]) {
        const element = document.querySelector(selector);
        if (!isHtmlElement(element)) continue;
        const rect = element.getBoundingClientRect();
        if (isSidebarInWorkspace(rect, bounds)) left = Math.max(left, rect.right);
    }
    const width = bounds.right - left;
    if (width < 80 || bounds.height < 80) return null;
    return new DOMRect(left, bounds.top, width, bounds.height);
}

function bindTitlebar(conversation: ConversationOverlay, surface: Element | null) {
    const frame = surface?.closest("[data-app-shell-frame]") ?? document;
    const previous = conversation.titlebar;
    const retained =
        previous?.matches(TITLEBAR) && frame.contains(previous) && displayed(previous)
            ? previous
            : null;
    const header = firstVisible(TITLEBAR, frame) ?? retained;
    const titlebar = surface && isHtmlElement(header) && !surface.contains(header) ? header : null;
    if (conversation.titlebar !== titlebar) {
        conversation.titlebar?.removeAttribute(CONVERSATION_TITLEBAR);
        titlebar?.setAttribute(CONVERSATION_TITLEBAR, "");
        conversation.titlebar = titlebar;
    }
}

function centerInBoard(box: DOMRect, extraWidth: number) {
    const inset = Math.min(16, Math.floor(box.width / 12));
    const availableWidth = box.width - inset * 2;
    const width = Math.min(availableWidth, Math.min(box.width * 0.88, 960) + extraWidth);
    const height = box.height * 0.86;
    return new DOMRect((box.width - width) / 2, (box.height - height) / 2, width, height);
}

function rectangleStyle({ left, top, width, height }: DOMRect): Record<string, string> {
    return { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` };
}

function conversationSummary(titlebar: HTMLElement | null): SummaryPlacement | null {
    const trigger =
        titlebar?.querySelector(SUMMARY_TOGGLE) ??
        document.querySelector(`${ACTIVE_MAIN} ${SUMMARY_TOGGLE}`);
    const expanded = trigger?.getAttribute("aria-expanded");
    if (expanded === "true") return "popover";
    return expanded == null && trigger?.getAttribute("aria-pressed") === "true" ? "inline" : null;
}

function placeConversation(
    box: DOMRect,
    panel: HTMLElement,
    { loading, titlebar, style }: ConversationOverlay,
    surface: Element | null,
) {
    const headerHeight = titlebar?.getBoundingClientRect().height ?? 0;
    const pane = surface && firstVisible(RIGHT_PANE, surface);
    const hasTabs = isHtmlElement(pane);
    const summary = loading ? null : conversationSummary(titlebar);
    const opening = centerInBoard(box, (hasTabs ? TAB_SPACE : 0) + (summary ? SUMMARY_SPACE : 0));
    const { x, y, width, height } = opening;
    const viewport = new DOMRect(box.x + x, box.y + y, width, height);
    if (loading) {
        Object.assign(loading.style, rectangleStyle(viewport));
        return;
    }
    const splitWidth =
        hasTabs && !surface?.querySelector(FULL_WIDTH_PANE) ? pane.style.width : null;
    const radius = Math.min(16, viewport.height / 2, viewport.width / 2);
    const titlebarHeight = Math.min(headerHeight, Math.max(0, viewport.height - 1));
    const rules =
        floatingConversationRules(viewport, opening, titlebarHeight, radius) +
        centeredConversationRules(viewport, titlebarHeight, splitWidth, summary);
    if (style.textContent !== rules) style.textContent = rules;
    panel.style.clipPath = conversationClip(box, opening, radius);
}

function floatingConversationRules(
    viewport: DOMRect,
    opening: DOMRect,
    titlebarHeight: number,
    radius: number,
) {
    const panelCorner = titlebarHeight ? 0 : radius;
    return `
        ${WORKSPACE} [data-app-shell-page-surface]:not([data-app-shell-active-page="false"] *) > :has(> ${MAIN_SURFACE}) {
            clip-path: none !important;
        }
        ${ACTIVE_MAIN}, ${FLOATING_TITLEBAR} {
            position: fixed !important;
            margin: 0 !important;
            width: ${viewport.width}px !important;
            box-sizing: border-box;
            background: var(--color-surface, Canvas) !important;
        }
        ${ACTIVE_MAIN} {
            inset: ${viewport.top + titlebarHeight}px auto auto ${viewport.left}px !important;
            height: ${viewport.height - titlebarHeight}px !important;
            border-radius: ${panelCorner}px ${panelCorner}px ${radius}px ${radius}px;
            overflow: hidden;
        }
        ${ACTIVE_MAIN} ${MAIN_LAYOUT} > :is(:only-child, :has(${MAIN_PANE})) {
            width: 100% !important;
        }
        ${FLOATING_TITLEBAR} {
            inset: ${viewport.top}px auto auto ${viewport.left}px !important;
            height: ${titlebarHeight}px !important;
            z-index: 31;
            border-radius: ${radius}px ${radius}px 0 0;
            -webkit-app-region: no-drag;
        }
        ${FLOATING_TITLEBAR} ${TITLEBAR_START} {
            display: none !important;
        }
        ${FLOATING_TITLEBAR} ${TITLEBAR_MAIN} {
            inset-inline-start: 0 !important;
        }
        [${SCRIM}]::before {
            content: "";
            position: absolute;
            inset: ${opening.top}px ${opening.left}px;
            border-radius: ${radius}px;
            box-shadow: 0 8px 30px light-dark(#252b3a48, #0009);
        }
    `;
}

function conversationClip(box: DOMRect, { left, top, right, bottom }: DOMRect, radius: number) {
    const outline = `M0 0H${box.width}V${box.height}H0Z`;
    const opening =
        `M${left + radius} ${top}H${right - radius}q${radius} 0 ${radius} ${radius}` +
        `V${bottom - radius}q0 ${radius} -${radius} ${radius}` +
        `H${left + radius}q-${radius} 0 -${radius} -${radius}` +
        `V${top + radius}q0 -${radius} ${radius} -${radius}Z`;
    return `path(evenodd, "${outline} ${opening}")`;
}

function centeredConversationRules(
    viewport: DOMRect,
    titlebarHeight: number,
    splitWidth: string | null,
    summary: SummaryPlacement | null,
) {
    const columnWidth = Math.min(SUMMARY_SPACE, viewport.width / 3);
    const reservedWidth = summary ? columnWidth : 0;
    const sideLimit = `${(viewport.width - reservedWidth) * 0.46}px`;
    const tabWidth = splitWidth ? `min(${splitWidth}, ${sideLimit})` : null;
    return `
        ${ACTIVE_MAIN} ${MAIN_LAYOUT} ${TIMELINE_SCROLL} {
            scrollbar-width: none !important;
        }
        ${splitWidth != null ? centeredSplitRules(tabWidth, sideLimit) : ""}
        ${summary === "popover" ? summaryPopupRules(viewport, titlebarHeight, columnWidth, tabWidth ?? "0px") : ""}
        ${POPPER_WRAPPER}:has(> ${POPOVER_CONTENT}[data-state="closed"] ${SUMMARY_CONTENT}) {
            visibility: hidden !important;
        }
    `;
}

function summaryPopupRules(
    viewport: DOMRect,
    titlebarHeight: number,
    columnWidth: number,
    tabWidth: string,
): string {
    const width = columnWidth - SUMMARY_INSET * 2;
    return `
        ${ACTIVE_MAIN} ${MAIN_LAYOUT}:not(${RIGHT_PANE} *) {
            margin-inline-end: ${columnWidth}px !important;
        }
        ${POPPER_WRAPPER}:has(> ${POPOVER_CONTENT} ${SUMMARY_CONTENT}) {
            left: calc(${viewport.right - columnWidth + SUMMARY_INSET}px - ${tabWidth}) !important;
            top: ${viewport.top + titlebarHeight + SUMMARY_INSET}px !important;
            transform: none !important;
            --radix-popper-available-height: ${viewport.height - titlebarHeight - SUMMARY_INSET * 2}px !important;
        }
        ${SUMMARY_POPUP} {
            clip-path: none !important;
            width: ${width}px !important;
        }
        ${SUMMARY_POPUP} ${SUMMARY_CONTENT} {
            max-width: 100% !important;
        }
    `;
}

function centeredSplitRules(tabWidth: string | null, sideLimit: string): string {
    const outerPane = `${RIGHT_PANE}:not(${RIGHT_PANE} *)`;
    const headerPane = `${FLOATING_TITLEBAR} ${outerPane}`;
    const bodyPane = `${ACTIVE_MAIN} ${outerPane}`;
    return `
        ${bodyPane},
        ${headerPane},
        ${FLOATING_TITLEBAR} [data-app-shell-header-slot="end"] {
            min-width: 0 !important;
            max-width: ${sideLimit} !important;
        }
        ${headerPane} > :only-child,
        ${bodyPane} > div > div > div:has([data-app-shell-tab-panel-controller="right"]) {
            width: 100% !important;
        }
        ${tabWidth ? `${FLOATING_TITLEBAR} ${TITLEBAR_MAIN} { inset-inline-end: ${tabWidth} !important; }` : ""}
    `;
}

function blockBoardBackground(page: HostedPage, blocked: Element | null) {
    if (page.background === blocked) return;
    if (page.background) page.background.inert = false;
    delete page.background;
    if (!isHtmlElement(blocked) || blocked.inert) return;
    blocked.inert = true;
    page.background = blocked;
}

function positionBoard(element: HTMLElement, workspace: Element | null, box: DOMRect | null) {
    element.style.position = "fixed";
    element.style.zIndex = "30";
    element.style.boxSizing = "border-box";
    element.style.overflow = "auto";
    if (isHtmlElement(workspace)) {
        const style = getComputedStyle(workspace);
        element.style.background = opaqueColor(workspace);
        element.style.color = style.color;
        element.style.font = style.font;
    }
    element.style.inset = box ? `${box.y}px auto auto ${box.x}px` : "48px";
    element.style.width = box ? `${box.width}px` : "auto";
    element.style.height = box ? `${box.height}px` : "auto";
}

function place(host: HostState): void {
    const page = host.page;
    if (!page) return;
    const { panel: element, drawer, conversation } = page;
    const box = contentBox(!!drawer);
    const workspace = document.querySelector(WORKSPACE);
    blockBoardBackground(
        page,
        conversation || !box ? null : drawer ? workspace : document.querySelector(ACTIVE_MAIN),
    );
    positionBoard(element, workspace, box);
    if (conversation) {
        const surface = box && !conversation.loading ? document.querySelector(ACTIVE_MAIN) : null;
        bindTitlebar(conversation, surface);
        if (!placeConversationActions(host, conversation)) return;
        if (box && !conversation.expanded) {
            placeConversation(box, element, conversation, surface);
            return;
        }
    }
    if (conversation?.style.textContent) conversation.style.textContent = "";
    element.style.clipPath = "";
}

function placeConversationActions(host: HostState, conversation: ConversationOverlay) {
    const mounted = conversation.actions?.place(conversation.titlebar) ?? false;
    const label = conversation.scrim.firstElementChild;
    if (isHtmlElement(label)) label.hidden = mounted;
    conversation.scrim.tabIndex = mounted ? -1 : 0;
    if (conversation.expanded && !mounted) {
        closePage(host);
        return false;
    }
    return true;
}

function preserveReadingPosition(conversation: ConversationOverlay, relayout: () => void) {
    const timeline = firstVisible(`${ACTIVE_MAIN} ${MAIN_LAYOUT} ${TIMELINE_SCROLL}`);
    const clamped = conversation.clampedReading;
    delete conversation.clampedReading;
    const top = timeline?.scrollTop ?? 0;
    const atEnd = timeline && timeline.scrollHeight - timeline.clientHeight - top <= 1;
    relayout();
    if (!timeline) return;
    if (conversation.expanded) {
        const expandedTop = timeline.scrollTop;
        const expandedEnd = timeline.scrollHeight - timeline.clientHeight;
        if (!atEnd && expandedTop < top - 1 && expandedEnd - expandedTop <= 1) {
            conversation.clampedReading = { timeline, floatingTop: top, expandedTop };
        }
    } else if (clamped?.timeline === timeline && Math.abs(top - clamped.expandedTop) <= 1) {
        timeline.scrollTop = clamped.floatingTop;
    }
}

function setConversationExpanded(
    host: HostState,
    conversation: ConversationOverlay,
    expanded = !conversation.expanded,
): boolean {
    const panel = host.page?.panel;
    if (host.page?.conversation !== conversation || !panel) return false;
    if (conversation.scrim.getAttribute(routeStatus) !== "current") {
        syncCardRoute(host, conversation);
        return false;
    }
    if (conversation.expanded === expanded) return true;
    if (!allowed(host, "toggle-focus")) return false;
    preserveReadingPosition(conversation, () => {
        conversation.expanded = expanded;
        conversation.actions?.setExpanded(conversation.expanded);
        panel.inert = conversation.expanded;
        panel.style.visibility = conversation.expanded ? "hidden" : "";
        place(host);
    });
    conversation.actions?.focus();
    return true;
}

function syncCardRoute(host: HostState, conversation: ConversationOverlay): void {
    if (host.page?.conversation !== conversation) return;
    const route = conversation.scrim.getAttribute(routeStatus);
    if (route === "changed" || (conversation.expanded && route !== "current")) {
        closePage(host, "target-changed");
        return;
    }
    if (route === "current") {
        conversation.actions ??= conversationActions(
            () => setConversationExpanded(host, conversation),
            () => dismissConversation(host),
        );
    } else {
        conversation.actions?.remove();
        conversation.actions = null;
    }
    place(host);
}

function watchNewConversation(
    host: HostState,
    page: HostedPage,
    conversation: ConversationOverlay,
) {
    conversation.stopWatching = page.workspace.navigation.subscribe((event) => {
        if ("end" in event || page.conversation !== conversation) return;
        const draft = event.page.kind === "draft";
        const submitted = event.reason === "draft-submitted" && event.page.kind === "conversation";
        if (event.reason === "native-navigation") return;
        if (draft || submitted) {
            conversation.scrim.setAttribute(routeStatus, "current");
            syncCardRoute(host, conversation);
        }
    });
}

function watchCardRoute(
    host: HostState,
    conversation: ConversationOverlay,
    target: ConversationTarget,
): void {
    const watch = host.options.watchConversation;
    const { scrim } = conversation;
    const id = scrim.getAttribute(routeAnchor);
    if (!watch || !id) return;
    const observer = new MutationObserver(() => syncCardRoute(host, conversation));
    let stopCloudTurn: (() => void) | undefined;
    conversation.stopWatching = () => {
        observer.disconnect();
        stopCloudTurn?.();
        scrim.removeAttribute(routeAnchor);
        scrim.dispatchEvent(new Event(stopRouteWatch));
    };
    void watch(target, id).then(
        (subscribed) => {
            if (host.page?.conversation !== conversation || subscribed !== true) return;
            observer.observe(scrim, { attributes: true, attributeFilter: [routeStatus] });
            if ("cloud" in target && scrim.getAttribute(routeStatus) === "current") {
                const page = renderedCloudPage(target.threadId, host.tasks?.container);
                if (page) stopCloudTurn = host.options.watchCloudTurn?.(target, page);
            }
            syncCardRoute(host, conversation);
        },
        (error: unknown) => {
            if (host.page?.conversation === conversation)
                host.options.proof("conversation-watch-unavailable", { error: String(error) });
        },
    );
}

function closeConversation(
    host: HostState,
    restoreFocus = false,
    end: NavigationEnd = "closed",
    page = host.page,
): void {
    if (!page?.conversation) return;
    const { conversation, panel } = page;
    delete page.conversation;
    conversation.end = end;
    conversation.opening?.abort();
    conversation.stopWatching?.();
    conversation.actions?.remove();
    conversation.style.remove();
    conversation.titlebar?.removeAttribute(CONVERSATION_TITLEBAR);
    clearConversationLoading(conversation);
    conversation.scrim.remove();
    if (conversation.background) conversation.background.inert = false;
    if (conversation.expanded) {
        panel.inert = false;
        panel.style.visibility = "";
    }
    if (host.page === page) place(host);
    conversation.closed?.();
    if (restoreFocus && host.page === page && !page.conversation) conversation.returnFocus();
}

function dismissConversation(host: HostState) {
    if (allowed(host, "close-conversation")) closeConversation(host, true);
}

function mountConversation(
    host: HostState,
    page: HostedPage,
    loading: HTMLElement,
    returnFocus: () => void,
    closed?: () => void,
) {
    const { panel } = page;
    const content = panel.firstElementChild;
    const background = isHtmlElement(content) && !content.inert ? content : null;
    const scrim = document.createElement("button");
    scrim.type = "button";
    scrim.setAttribute(SCRIM, "");
    scrim.setAttribute("aria-label", "关闭会话");
    scrim.style.cssText =
        "position:absolute;inset:0;z-index:1;border:0;cursor:pointer;background:light-dark(#262d431b,#0b0c1070);color:inherit;font:inherit;-webkit-app-region:no-drag;";
    const label = document.createElement("span");
    label.textContent = "关闭会话";
    label.style.cssText =
        "position:absolute;top:6px;right:16px;padding:3px 10px;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:8px;background:Canvas;";
    scrim.append(label);
    scrim.addEventListener("click", () => dismissConversation(host));
    const style = document.createElement("style");
    const conversation: ConversationOverlay = {
        style,
        scrim,
        titlebar: null,
        end: "closed",
        background,
        returnFocus,
        loading,
        expanded: false,
        actions: null,
        ...(closed ? { closed } : {}),
    };
    page.conversation = conversation;
    if (background) background.inert = true;
    document.head.append(style);
    panel.append(scrim, loading);
    place(host);
    return conversation;
}

function loadingConversation(): HTMLElement {
    const loading = document.createElement("section");
    loading.setAttribute(LOADING, "");
    loading.setAttribute("aria-label", "正在打开会话");
    loading.style.cssText =
        "position:fixed;z-index:2;margin:0;box-sizing:border-box;overflow:hidden;border:1px solid color-mix(in srgb,currentColor 14%,transparent);border-radius:16px;background:var(--color-surface,Canvas);box-shadow:0 18px 56px light-dark(#141b353b,#0009);";
    return loading;
}

function animateConversation(loading: HTMLElement, scrim: HTMLElement, origin?: DOMRect) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const from =
        origin?.width && origin.height
            ? { ...rectangleStyle(origin), borderRadius: "10px", boxShadow: "none" }
            : { opacity: 0, transform: "scale(.96)" };
    loading.animate([from, {}], {
        duration: 360,
        easing: "cubic-bezier(.22,.78,.24,1)",
    });
    scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280 });
}

function clearConversationLoading(conversation: ConversationOverlay) {
    const { loading, scrim } = conversation;
    if (!loading) return;
    for (const animation of [...loading.getAnimations({ subtree: true }), ...scrim.getAnimations()])
        animation.cancel();
    loading.remove();
    conversation.loading = null;
}

async function waitForConversation(
    host: HostState,
    conversation: ConversationOverlay,
    draft: boolean,
    destination?: ConversationTarget,
) {
    const deadline = performance.now() + 5000;
    const selector = draft ? DRAFT_COMPOSER : CONVERSATION_CONTENT;
    const cloudThreadId = destination && "cloud" in destination ? destination.threadId : undefined;
    while (host.page?.conversation === conversation) {
        const scope = cloudThreadId
            ? renderedCloudPage(cloudThreadId, host.tasks?.container)
            : document.querySelector(ACTIVE_MAIN);
        const content = scope && firstVisible(selector, scope);
        const surface = content?.closest(ACTIVE_MAIN);
        if (isHtmlElement(surface) && isHtmlElement(content)) return draft ? content : surface;
        if (performance.now() >= deadline) throw new Error("等待 Codex 会话加载超时。");
        await whileActive(
            host.signal,
            () => new Promise<void>((resolve) => afterDelay(host.signal, 50, resolve)),
        );
    }
    return null;
}

function returnFocusToTrigger(
    panel: HTMLElement,
    navigate: Parameters<OpenConversation>[0],
    origin?: HTMLElement,
    restoreFocus?: () => void,
) {
    if (restoreFocus) return restoreFocus;
    const findCardTrigger = typeof navigate === "function" ? undefined : navigate.findCardTrigger;
    const root = panel.firstElementChild?.shadowRoot;
    const focus = root?.activeElement ?? document.activeElement;
    const trigger =
        origin && !origin.contains(focus)
            ? origin.matches("button")
                ? origin
                : origin.querySelector("button")
            : focus;
    return () => {
        const current =
            isHtmlElement(trigger) && trigger.isConnected ? trigger : findCardTrigger?.();
        if (current?.isConnected) current.focus({ preventScroll: true });
    };
}

async function openOverlayTarget(
    conversation: ConversationOverlay,
    navigate: Parameters<OpenConversation>[0],
) {
    if (typeof navigate === "function") {
        await navigate();
        return;
    }
    const opening = new AbortController();
    conversation.opening = opening;
    const attempt = { id: crypto.randomUUID(), signal: opening.signal };
    conversation.scrim.setAttribute(routeAnchor, attempt.id);
    return whileActive(attempt.signal, () => navigate.openCard(attempt));
}

async function openConversation(
    host: HostState,
    navigate: Parameters<OpenConversation>[0],
    origin?: HTMLElement,
    options?: Parameters<OpenConversation>[2],
): ReturnType<OpenConversation> {
    if (options?.draft !== undefined && options.draft !== "new") return "unavailable";
    const page = host.page;
    const visit = page?.workspace.id;
    if (page?.workspacePending) await page.workspacePending;
    if (
        !page ||
        page.workspace.id !== visit ||
        host.page !== page ||
        !allowed(host, "open-conversation") ||
        !contentBox(!!page.drawer)
    )
        return "unavailable";
    const { panel } = page;
    const start = origin?.getBoundingClientRect();
    const loading = loadingConversation();
    const returnFocus = returnFocusToTrigger(panel, navigate, origin, options?.restoreFocus);
    const conversation = mountConversation(host, page, loading, returnFocus, options?.closed);
    if (options?.draft === "new") conversation.scrim.setAttribute(boardNewConversation, "");
    conversation.scrim.focus({ preventScroll: true });
    try {
        animateConversation(loading, conversation.scrim, start);
        const destination = await openOverlayTarget(conversation, navigate);
        if (host.page?.conversation !== conversation) return conversation.end;
        const target = await waitForConversation(
            host,
            conversation,
            options?.draft !== undefined,
            destination,
        );
        if (!target || host.page?.conversation !== conversation) return conversation.end;
        if (panel.hasAttribute(workspaceRouteChanged)) return "target-changed";
        clearConversationLoading(conversation);
        place(host);
        target.focus({ preventScroll: true });
        if (destination) watchCardRoute(host, conversation, destination);
        else if (options?.draft === "new") watchNewConversation(host, page, conversation);
        return "opened";
    } catch (error) {
        if (host.page?.conversation !== conversation) return conversation.end;
        closeConversation(host, true);
        throw error;
    }
}

function currentInteraction(host: HostState, event?: KeyboardEvent) {
    const { page } = host;
    const surface = page?.conversation
        ? page.conversation.expanded
            ? "focus"
            : "conversation"
        : page?.drawer
          ? "drawer"
          : page
            ? "board"
            : "native";
    const state = interactionState(
        surface,
        page?.panel.firstElementChild?.shadowRoot ?? host.tasks?.container?.shadowRoot,
        event,
    );
    if (page?.panel.hasAttribute(boardNewConversation)) state.edit = "saving";
    return state;
}

function allowed(host: HostState, action: Interaction) {
    return decideInteraction(currentInteraction(host), action).allowed;
}

function nativeButtonClass(): string {
    const workspace = document.querySelector(WORKSPACE);
    if (!isHtmlElement(workspace)) return "";
    for (const button of workspace.querySelectorAll("button")) {
        if (button.hasAttribute(ITEM) || button.closest(`[${PAGE}]`) != null) continue;
        if ((button.textContent?.trim().length ?? 0) === 0) continue;
        return button.className;
    }
    return "";
}

function pageContent(host: HostState, item: SidebarItemRegistration): HTMLElement {
    const heading = document.createElement("h1");
    heading.textContent = item.page.title;
    heading.style.margin = "0 0 12px";
    heading.style.fontSize = "28px";
    const body = document.createElement("p");
    body.textContent = item.page.body;
    body.style.margin = "0";
    body.style.fontSize = "16px";
    const back = document.createElement("button");
    back.type = "button";
    back.textContent = "Back";
    back.className = nativeButtonClass();
    back.style.marginTop = "20px";
    back.addEventListener("click", () => closePage(host));
    const inner = document.createElement("div");
    inner.style.padding = "32px";
    inner.append(heading, body, back);
    return inner;
}

function markActiveItem(id: string): void {
    for (const button of document.querySelectorAll(`[${ITEM}]`)) {
        if (!isHtmlElement(button)) continue;
        button.setAttribute("aria-current", button.getAttribute(ITEM) === id ? "page" : "false");
    }
}

function widenBoard(host: HostState, panel: HTMLElement, origin: HTMLElement) {
    const style = document.createElement("style");
    const navigation = `${RAIL}, aside:has(${sidebarScroll})`;
    style.textContent = `
        body:has(> [${WIDE_BOARD}]:not([inert])) :is(${navigation}, :is(${navigation}) *) {
            visibility: hidden !important;
            pointer-events: none !important;
        }
    `;
    document.head.append(style);
    const observer = new MutationObserver(() => {
        if (host.page?.panel === panel && panel.hasAttribute(workspaceRouteChanged))
            closePage(host, "target-changed");
    });
    observer.observe(panel, { attributes: true, attributeFilter: [workspaceRouteChanged] });
    return { origin, style, stopWatching: () => observer.disconnect() };
}

function rememberDrawerFocus({ panel, drawer, workspace }: HostedPage) {
    const root = panel.firstElementChild?.shadowRoot;
    if (!root || !drawer) return;
    root.addEventListener(
        "focusin",
        () => {
            const current = root.activeElement;
            if (current instanceof HTMLElement && current.id !== BOARD_COLLAPSE)
                drawer.focus = current;
        },
        { signal: workspace.signal },
    );
}

function rememberDrawerScroll(panel: HTMLElement) {
    const root = panel.firstElementChild?.shadowRoot;
    const panes = [
        panel,
        ...(root?.querySelectorAll<HTMLElement>("#board-viewport, .cards") ?? []),
    ];
    const offsets = panes.map((pane) => ({ pane, left: pane.scrollLeft, top: pane.scrollTop }));
    return () => {
        for (const { pane, left, top } of offsets) {
            if (pane.isConnected) pane.scrollTo({ left, top, behavior: "instant" });
        }
    };
}

function collapseBoard(host: HostState) {
    const page = host.page;
    if (!page?.drawer || !allowed(host, "collapse")) return;
    const { panel, drawer } = page;
    drawer.restoreScroll = rememberDrawerScroll(panel);
    const focus = panel.firstElementChild?.shadowRoot?.activeElement;
    if (isHtmlElement(focus) && focus.id !== BOARD_COLLAPSE) drawer.focus = focus;
    delete host.page;
    host.parked = page;
    host.cover(false);
    panel.hidden = true;
    panel.inert = true;
    panel.removeAttribute(PAGE);
    panel.removeAttribute(WIDE_BOARD);
    page.workspace.suspend();
    blockBoardBackground(page, null);
    host.tasks?.reconcile(false);
    const origin = drawer.origin.isConnected
        ? drawer.origin
        : host.tasks?.container?.shadowRoot?.getElementById("board-expand");
    origin?.setAttribute("aria-expanded", "false");
    origin?.focus({ preventScroll: true });
    host.options.proof("drawer-collapsed", shellFacts(host));
}

function watchWorkspace(host: HostState, page: HostedPage) {
    const id = page.workspace.id;
    const owns = () => host.page === page && page.workspace.id === id;
    const watching = host.options.watchWorkspace?.(id, !!page.drawer);
    if (!watching) return;
    page.workspacePending = watching
        .then((watched) => {
            if (watched !== true && owns()) reportFailure(host, "Workspace router unavailable");
        })
        .catch((error: unknown) => {
            if (owns()) reportFailure(host, error);
        })
        .finally(() => {
            if (owns()) delete page.workspacePending;
        });
}

function createPage(host: HostState, id: string, origin?: HTMLElement): HostedPage {
    const panel = document.createElement("section");
    panel.setAttribute("data-codex-character-input-boundary", "");
    panel.addEventListener("keydown", containEscape);
    (document.body ?? document.documentElement).append(panel);
    const workspace = bindWorkspaceNavigation(panel, !!origin, host.options.openTarget);
    const page: HostedPage = { id, panel, workspace, unmount: undefined };
    if (origin) page.drawer = widenBoard(host, panel, origin);
    return page;
}

function revealDrawer(panel: HTMLElement, drawer: BoardDrawer) {
    const root = panel.firstElementChild?.shadowRoot;
    drawer.restoreScroll?.();
    delete drawer.restoreScroll;
    const focus = drawer.focus;
    if (focus?.isConnected && focus.checkVisibility({ visibilityProperty: true }))
        focus.focus({ preventScroll: true });
    if (!root?.activeElement) root?.getElementById(BOARD_COLLAPSE)?.focus({ preventScroll: true });
    drawer.origin.setAttribute("aria-expanded", "true");
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        panel.firstElementChild?.animate(
            [
                { opacity: 0.5, clipPath: "inset(0 12% 0 0)" },
                { opacity: 1, clipPath: "inset(0 0% 0 0)" },
            ],
            { duration: 180, easing: "cubic-bezier(.22,.78,.24,1)" },
        );
}

function retainedDrawer(host: HostState, id: string) {
    if (host.parked?.id === id && host.parked.panel.isConnected) return host.parked;
    return undefined;
}

function openPage(host: HostState, item: SidebarItemRegistration, origin?: HTMLElement): void {
    if (host.signal.aborted || !allowed(host, "switch-mode")) return;
    if (origin && host.page?.drawer) return;
    const retained = origin && retainedDrawer(host, item.id);
    if (!retained) closePage(host);
    if (host.signal.aborted || host.page) return;
    delete host.parked;
    const page = retained ?? createPage(host, item.id, origin);
    const { panel, drawer } = page;
    host.page = page;
    host.cover(true);
    if (origin && drawer) {
        drawer.origin = origin;
        panel.setAttribute(WIDE_BOARD, "");
    }
    panel.setAttribute(PAGE, item.id);
    panel.hidden = false;
    panel.inert = false;
    page.workspace.resume();
    watchWorkspace(host, page);
    if (!retained) {
        mountExtensionPage(host, page);
        rememberDrawerFocus(page);
    }
    if (host.page !== page) return;
    if (!page.unmount) panel.append(pageContent(host, item));
    place(host);
    if (drawer) revealDrawer(panel, drawer);
    reportPage(host, page, item);
    markActiveItem(item.id);
}

function reportPage(host: HostState, page: HostedPage, item: SidebarItemRegistration) {
    const box = contentBox(!!page.drawer);
    host.options.proof("page-rendered", {
        id: item.id,
        route: item.route,
        left: box?.x ?? null,
        top: box?.y ?? null,
        width: box?.width ?? null,
        height: box?.height ?? null,
        background: page.panel.style.background,
        ...shellFacts(host),
    });
}

function mountExtensionPage(host: HostState, page: HostedPage) {
    const { id, panel, workspace, drawer } = page;
    const owns = () => host.page === page;
    const active = () => owns() && !panel.hasAttribute(workspaceRouteChanged);
    try {
        const unmount = host.options.mountPage?.(
            id,
            panel,
            {
                signal: workspace.signal,
                navigation: workspace.navigation,
                close() {
                    if (active() && allowed(host, "collapse")) closePage(host);
                },
                openConversation: (navigate, trigger, options) =>
                    active()
                        ? openConversation(host, navigate, trigger, options)
                        : Promise.resolve(workspace.end() ?? "target-changed"),
                closeConversation() {
                    if (active()) closeConversation(host, true);
                },
                setConversationExpanded(expanded) {
                    return (
                        active() &&
                        !!host.page?.conversation &&
                        setConversationExpanded(host, host.page?.conversation, expanded)
                    );
                },
                ...(drawer && {
                    collapse: () => {
                        if (active()) collapseBoard(host);
                    },
                }),
            },
            drawer ? workspace : undefined,
        );
        if (owns()) page.unmount = unmount;
        else unmount?.();
    } catch (error) {
        if (active()) closePage(host);
        throw error;
    }
}

function closePage(host: HostState, end: NavigationEnd = "closed"): void {
    const page = host.page ?? host.parked;
    if (!page) return;
    delete host.page;
    delete host.parked;
    host.cover(false);
    const { workspace, drawer, unmount, panel } = page;
    if (drawer) {
        drawer.origin.setAttribute("aria-expanded", "false");
        drawer.stopWatching();
        drawer.style.remove();
    }
    blockBoardBackground(page, null);
    try {
        closeConversation(host, false, end, page);
    } finally {
        try {
            try {
                workspace.stop(end);
            } finally {
                unmount?.();
            }
        } finally {
            panel.remove();
            if (!host.page)
                for (const button of document.querySelectorAll(`[${ITEM}]`))
                    button.removeAttribute("aria-current");
        }
    }
    if (!host.signal.aborted) host.options.proof("page-closed", shellFacts(host));
}

function handleClick(host: HostState, event: MouseEvent): void {
    if (host.page?.id == null) return;
    const target = event.target;
    if (!isElement(target)) return;
    if (target.closest(`[${ITEM}]`) != null || target.closest(`[${PAGE}]`) != null) return;
    if (target.closest(NAVIGATION) === null) return;
    if (!allowed(host, "switch-mode")) consume(event);
    else closePage(host, "target-changed");
}

function reportMissing(host: HostState): void {
    if (host.sawMount) {
        host.sawMount = false;
        host.options.proof("sidebar-removed", shellFacts(host));
        return;
    }
    if (host.reportedMissing) return;
    host.reportedMissing = true;
    host.options.proof("shell-observed", shellFacts(host));
}

function pruneItems(host: HostState, parent?: HTMLElement): void {
    for (const node of document.querySelectorAll(`[${ITEM}]`)) {
        const id = node.getAttribute(ITEM);
        if (!parent?.contains(node) || !host.items.some((item) => item.id === id)) node.remove();
    }
}

function reportMounted(host: HostState, mount: Mount): void {
    if (host.sawMount || host.items.length === 0) return;
    host.sawMount = true;
    host.options.proof("sidebar-mounted", {
        kind: mount.kind,
        sampleClass: mount.sample?.className ?? "",
        ...shellFacts(host),
    });
    if (!host.autoOpen || host.autoOpened) return;
    host.autoOpened = true;
    const item = host.items[0];
    if (item != null) afterDelay(host.signal, 1200, () => openPage(host, item));
}

function render(host: HostState): void {
    if (host.applying || host.signal.aborted) return;
    host.applying = true;
    try {
        if (host.page && !host.page.panel.isConnected) closePage(host, "target-changed");
        const drawer = !!host.page?.drawer;
        const selector = nativeModeControl(drawer);
        host.tasks?.reconcile(drawer, selector?.ariaExpanded === "true");
        const modes = host.modes?.reconcile(host.tasks?.container, selector);
        if (host.page?.drawer) {
            place(host);
            return;
        }
        const mount = chooseMount();
        pruneItems(host, mount?.parent);
        if (mount == null) {
            reportMissing(host);
        } else {
            for (const item of host.items) {
                if (modes && item.id === "session-board") {
                    mount.parent.querySelector(`[${ITEM}="session-board"]`)?.remove();
                } else ensureItem(host, item, mount);
            }
            reportMounted(host, mount);
        }
        place(host);
    } finally {
        host.applying = false;
    }
}

function apply(host: HostState, payload: unknown): void {
    const state = parseUiPayload(payload);
    host.items = state.items;
    host.autoOpen = state.autoOpen;
    render(host);
}

const menuAttributes = [
    "aria-disabled",
    "aria-checked",
    "aria-haspopup",
    "aria-labelledby",
    "disabled",
    "id",
    "role",
];

function watchShell(host: HostState, observer: MutationObserver): void {
    const root = document.documentElement;
    if (host.signal.aborted || !isHtmlElement(root)) return;
    observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
            "class",
            "style",
            "hidden",
            "inert",
            "aria-hidden",
            "aria-expanded",
            "aria-controls",
            "aria-pressed",
            "data-app-shell-right-panel-full-width",
            sidebarScrollMarker,
            productModeAttribute,
            "aria-label",
            ...menuAttributes,
            ...CONVERSATION_MARKERS,
        ],
    });
    render(host);
}

function shellChanged(mutation: MutationRecord): boolean {
    if (mutation.type === "childList") return true;
    if (
        mutation.attributeName === sidebarScrollMarker ||
        mutation.attributeName === productModeAttribute
    )
        return true;
    const { attributeName: name, target: element } = mutation;
    if (!isElement(element) || !name) return false;
    if (
        element.matches(
            '[data-sidebar-navigation-root] button[aria-haspopup="menu"], [data-codex-enhancer-mode]',
        )
    )
        return true;
    if (name === "aria-expanded" || name === "aria-controls")
        return element.hasAttribute("data-thread-summary-panel-toggle");
    if (name === "aria-label") return false;
    if (menuAttributes.includes(name))
        return (
            element.matches(
                '[data-sidebar-navigation-root] button, [role="menu"], [role="menuitem"]',
            ) ||
            (name === "role" && !!element.querySelector("[data-codex-enhancer-choice]"))
        );
    if (CONVERSATION_MARKERS.includes(name)) return true;
    return (
        element.matches(`${NAVIGATION}, ${SUMMARY_TOGGLE}, ${RIGHT_PANE}, ${MAIN_LAYOUT}`) ||
        element.matches(
            name === "hidden" ? `${sidebarScroll}, ${sidebarScroll} > *` : sidebarScroll,
        ) ||
        element.querySelector(
            `${NAVIGATION}, ${sidebarScroll}, [data-sidebar-navigation-root] button[aria-haspopup="menu"]`,
        ) != null
    );
}

function stop(host: HostState, observer: MutationObserver): void {
    observer.disconnect();
    try {
        closePage(host);
    } finally {
        try {
            host.modes?.stop();
            host.tasks?.stop();
        } finally {
            pruneItems(host);
        }
    }
}

export function startUiHost(options: UiHostOptions, owner?: AbortSignal): UiHost {
    owner?.throwIfAborted();
    const events = new AbortController();
    const { signal } = events;
    const host: HostState = {
        cover: bindInteractions(signal, (event) => currentInteraction(host, event), {
            modeControl: () => nativeModeControl(!!host.page?.drawer),
            board: () => closePage(host),
            drawer: () => collapseBoard(host),
            conversation: () => dismissConversation(host),
            focus: () => {
                const conversation = host.page?.conversation;
                if (conversation) setConversationExpanded(host, conversation, false);
            },
        }),
        signal,
        options,
        items: [],
        autoOpen: false,
        autoOpened: false,
        applying: false,
        sawMount: false,
        reportedMissing: false,
    };
    const mountTasks = options.mountTasks;
    if (mountTasks) {
        host.modes = createModeMenu(
            () => allowed(host, "switch-mode"),
            (active) => {
                if (!active && host.page?.drawer) collapseBoard(host);
                host.tasks?.show(active);
            },
            options.modeSelection,
        );
        host.tasks = taskSidebarSurface(
            (surface) =>
                mountTasks(surface, (origin) => {
                    const item = host.items.find(({ id }) => id === "session-board");
                    if (item) openPage(host, item, origin);
                }),
            options.proof,
        );
    }
    const observer = new MutationObserver((mutations) => {
        if (mutations.some(shellChanged)) render(host);
    });
    const stopWatching = (): void => {
        if (signal.aborted) return;
        events.abort();
        stop(host, observer);
    };
    function receive(payload: unknown) {
        if (signal.aborted) return;
        try {
            apply(host, payload);
        } catch (error) {
            reportFailure(host, error);
        }
    }
    try {
        const watch = (): void => watchShell(host, observer);
        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", watch, { once: true, signal });
        } else {
            watch();
        }
        document.addEventListener("click", (event) => handleClick(host, event), {
            capture: true,
            signal,
        });
        window.addEventListener("resize", () => render(host), { signal });
        document.addEventListener("visibilitychange", () => render(host), { signal });
        if (owner) owner.addEventListener("abort", stopWatching, { once: true, signal });
        else window.addEventListener("pagehide", stopWatching, { once: true, signal });
        options.subscribe(receive, signal);
        options.fetchState().then(receive, (error: unknown) => {
            if (!signal.aborted) reportFailure(host, error);
        });
        afterDelay(signal, 4000, () => {
            if (!host.sawMount)
                host.options.proof("shell-observed", { delayed: true, ...shellFacts(host) });
        });
    } catch (error) {
        stopWatching();
        throw error;
    }
    return {
        stop: stopWatching,
        canSwitchMode: () => allowed(host, "switch-mode"),
        sidebarMounted() {
            if (signal.aborted || !host.items.some((item) => item.id === "session-board"))
                return false;
            const container = host.tasks?.container;
            if (!container?.isConnected || !container.shadowRoot?.querySelector("[data-v-app]"))
                return false;
            if (document.querySelector(`[${ITEM}="session-board"]`)?.isConnected) return true;
            const binding = currentModeBinding(!!host.page?.drawer);
            return !!binding && container.getAttribute(productModeAttribute) === binding.native;
        },
    };
}
