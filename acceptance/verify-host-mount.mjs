import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { connect, evaluate } from "../dist/installer/official/attach.js";
import { pollOfficial, readPort, targets } from "../dist/installer/official/launch.js";

const runtime = resolve(process.argv[2] ?? "dist/runtime");
const browser = process.env.BOARD_TEST_BROWSER ?? "google-chrome";
function verifyReselection(surface, button, toggles, permit) {
    const reselect = () => button.dispatchEvent(new Event("codex-enhancer:reselect-native-mode"));
    const mode = "data-codex-enhancer-product-mode";
    permit(false);
    reselect();
    permit(true);
    surface.setAttribute(mode, "codex");
    reselect();
    if (toggles.join() !== "true") throw Error("a locked or stale command changed the sidebar");
    surface.setAttribute(mode, "work");
    const schedule = window.requestAnimationFrame;
    const frames = [];
    try {
        window.requestAnimationFrame = (callback) => frames.push(callback);
        const remount = (allowed) => {
            surface.remove();
            reselect();
            document.body.append(surface);
            permit(allowed);
            frames.shift()();
        };
        remount(false);
        if (toggles.join() !== "true") throw Error("a command outlived its permission");
        permit(true);
        remount(true);
        if (toggles.join() !== "true,false") throw Error("the native selection was lost");
    } finally {
        window.requestAnimationFrame = schedule;
    }
}

function startupSurface(native) {
    const root = document.createElement("aside");
    const title = native === "work" ? "ChatGPT" : "Codex";
    const extra = native === "work" ? "<svg><title>ChatGPT</title></svg>" : "";
    root.setAttribute("data-sidebar-navigation-root", "true");
    root.innerHTML = `<nav>
        <button id="launch" aria-haspopup="menu" aria-expanded="true" aria-controls="launch-menu" aria-label="Switch mode: ${title}"><span class="sr-only">${title}</span>${extra}</button>
        <style>#launch-menu span > span { display:block; line-height:16px }</style>
        <div id="launch-menu" role="menu" aria-labelledby="launch">
            <div role="menuitem"><span><span>ChatGPT</span><span>Explore</span></span></div>
            <div role="menuitem"><span><span>Codex</span><span>Build</span></span></div>
        </div>
    </nav>`;
    document.body.append(root);
    const button = root.querySelector("button");
    const popup = root.querySelector('[role="menu"]');
    const selected = popup.children[native === "work" ? 0 : 1];
    selected.insertAdjacentHTML("beforeend", '<svg style="position:absolute"></svg>');
    return { root, button, popup, selected, title };
}

function verifyChoice(popup, selected, choice) {
    const [name, description] = choice?.querySelectorAll("span > span") ?? [];
    if (
        popup.children.length !== 3 ||
        name?.textContent !== "Enhancer" ||
        description?.textContent !== "Organize sessions by status" ||
        description.getBoundingClientRect().top < name.getBoundingClientRect().bottom ||
        choice.offsetHeight !== selected.offsetHeight
    )
        throw Error("inconsistent Enhancer menu copy or row height");
}

function verifyModeStartup({ nativeModeControl }, { createModeMenu }, surface, confirmChoice) {
    for (const native of ["work", "codex"]) {
        const selection = {};
        const { root, button, popup, selected, title } = surface(native);
        const toggles = [];
        const record = (active) => toggles.push(active);
        const mount = () => createModeMenu(() => true, record, selection);
        let mode = mount();
        const sync = () => mode.reconcile(root, nativeModeControl());
        const attribute = "data-codex-enhancer-product-mode";
        if (sync() || toggles.length) throw Error("startup guessed an unconfirmed native mode");
        root.setAttribute(attribute, native);
        const verify = (active) => {
            if (!sync()) throw Error(`verified startup mode was not bound: ${native}`);
            const choice = popup.querySelector("[data-codex-enhancer-choice]");
            confirmChoice(popup, selected, choice);
            if (
                button.ariaLabel !== `Switch mode: ${active ? "Enhancer" : title}` ||
                !!choice.querySelector("svg") !== active ||
                selected.hasAttribute("data-codex-enhancer-selected") !== active ||
                root.getAttribute(attribute) !== native
            )
                throw Error(`incorrect Enhancer selection or native mode: ${native}`);
            return choice;
        };
        verify(true);
        sync();
        if (toggles.join() !== "true") throw Error("startup did not select Enhancer exactly once");
        selected.click();
        verify(false);
        root.removeAttribute(attribute);
        sync();
        root.setAttribute(attribute, native);
        verify(false);
        mode.stop();
        mode = mount();
        if (toggles.join() !== "true,false") throw Error("remount overrode a native choice");
        verify(false).click();
        verify(true);
        mode.stop();
        if (button.ariaLabel !== `Switch mode: ${title}` || popup.children.length !== 2)
            throw Error("stopping the startup menu left a modified native control");
        root.remove();
    }
}

function verifyModeDecoy({ nativeModeControl }, { createModeMenu }) {
    const surface = document.createElement("div");
    surface.setAttribute("data-sidebar-navigation-root", "true");
    surface.setAttribute("data-codex-enhancer-product-mode", "work");
    surface.innerHTML = `<nav>
        <button id="preferences" aria-haspopup="menu" aria-controls="settings" aria-expanded="true"
          data-size="lg" data-optically-align="start" aria-label="Sidebar settings">Settings</button>
        <div id="settings" role="menu" aria-labelledby="preferences">
          <div role="menuitem"><div><span><span>Theme</span><span>Colors</span></span><svg></svg></div></div>
          <div role="menuitem">Language</div>
        </div>
    </nav>`;
    document.body.append(surface);
    const menu = createModeMenu(
        () => true,
        () => {
            throw Error("settings changed the mode");
        },
        {},
    );
    const bound = menu.reconcile(surface, nativeModeControl());
    if (surface.querySelector("[data-codex-enhancer-choice]"))
        throw Error("Enhancer entered the settings menu");
    if (bound) throw Error("settings reported as a mode binding");
    const button = surface.querySelector("button");
    button.ariaLabel = "Current: ChatGPT Work";
    button.textContent = "ChatGPT Work";
    if (
        menu.reconcile(surface, nativeModeControl()) ||
        surface.querySelector("[data-codex-enhancer-choice]")
    )
        throw Error("mode-shaped button owns a non-mode menu");
    button.ariaExpanded = "false";
    button.ariaLabel = "ChatGPT Work settings";
    if (nativeModeControl()) throw Error("closed preferences captured native mode commands");
    button.ariaLabel = "Current mode: ChatGPT Work / Codex";
    if (nativeModeControl()) throw Error("a conflicting choice reported a native identity");
    menu.stop();
    surface.remove();
}

function verifyMenuIntegration({ createModeMenu }, reselectMode, setLocale) {
    const surface = document.createElement("div");
    const nav = document.createElement("nav");
    nav.setAttribute("data-sidebar-navigation-root", "true");
    nav.innerHTML = `<div role="navigation"><button id="trigger" aria-haspopup="menu" aria-label="Switch mode ChatGPT Work" aria-expanded="true" aria-controls="test-choices"><span class="sr-only">ChatGPT Work</span></button></div>
        <div id="test-choices" role="menu" aria-labelledby="trigger">
          <div role="menuitem" tabindex="-1"><div><span><span>ChatGPT Work</span><span>Explore</span></span><svg></svg></div></div>
          <div role="menuitem" tabindex="-1"><div><span><span>Codex</span><span>Build</span></span></div></div>
        </div>`;
    document.body.append(nav);
    document.body.append(surface);
    const button = nav.querySelector("button");
    const menu = nav.querySelector('[role="menu"]');
    const choice = () => menu.querySelector("[data-codex-enhancer-choice]");
    let allowed = true;
    const toggles = [];
    const mode = createModeMenu(
        () => allowed,
        (active) => toggles.push(active),
    );
    function observe(value) {
        surface.setAttribute("data-codex-enhancer-product-mode", value);
        mode.reconcile(surface, button);
        if (menu.childElementCount !== 3 || !choice()) throw Error("missing or duplicate mode");
    }
    observe("work");
    const press = (key) =>
        document.activeElement.dispatchEvent(
            new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
        );
    menu.children[1].focus();
    press("ArrowDown");
    if (document.activeElement !== choice()) throw Error("third mode unreachable");
    const focused = choice();
    for (const [locale, text] of [
        ["zh-CN", "按状态浏览会话，打开看板"],
        ["en-US", "Organize sessions by status"],
    ]) {
        setLocale(locale);
        observe("work");
        if (choice() !== focused || document.activeElement !== focused || toggles.length)
            throw Error("translating the menu changed its selection or focus");
        if (focused.lang !== locale || !focused.textContent.endsWith(text))
            throw Error("the focused menu did not follow the enhanced UI language");
        if (button.ariaLabel !== "Switch mode ChatGPT Work")
            throw Error("the UI language changed the native mode caption");
    }
    press("Enter");
    choice().click();
    allowed = false;
    menu.firstElementChild.click();
    allowed = true;
    menu.children[1].click();
    observe("work");
    if (toggles.join() !== "true" || !button.ariaLabel.includes("Enhancer"))
        throw Error("a repeated, blocked or unconfirmed choice changed the sidebar");
    reselectMode(surface, button, toggles, (value) => {
        allowed = value;
    });
    choice().click();
    button.textContent = "Codex";
    button.ariaLabel = "Switch mode Codex";
    menu.children[1].firstElementChild.append(menu.querySelector("svg"));
    observe("codex");
    const retired = choice();
    mode.stop();
    setLocale("zh-CN");
    if (retired.lang !== "en-US") throw Error("a retired menu retained its language listener");
    setLocale("en-US");
    retired.click();
    if (
        toggles.join() !== "true,false,true,false" ||
        choice() ||
        button.ariaLabel !== "Switch mode Codex"
    )
        throw Error("stopping the menu retained the choice, label or handler");
    surface.remove();
    nav.remove();
}

function verifyPopupLifetime({ button, menu, root, work, choice, toggles, verify }) {
    const stale = choice();
    const original = work.cloneNode(true);
    work.replaceWith(original);
    stale.click();
    if (toggles.length) throw Error("a retired row confirmed an obsolete selection");
    verify(true);
    if (choice() === stale) throw Error("a replacement row kept an old mode listener");
    original.replaceWith(work);
    verify(true);
    button.disabled = true;
    choice().click();
    if (toggles.length) throw Error("a disabled owner changed the sidebar");
    button.disabled = false;
    menu.removeAttribute("aria-labelledby");
    choice().click();
    if (toggles.length) throw Error("a stale popup confirmed a mode switch");
    menu.setAttribute("aria-labelledby", button.id);
    const newer = button.cloneNode(true);
    button.addEventListener("keydown", () => button.replaceWith(newer), { once: true });
    choice().click();
    if (toggles.length) throw Error("a replaced button accepted a stale selection");
    verify(true);
    const retired = choice();
    newer.replaceWith(button);
    verify(true);
    retired.click();
    if (
        toggles.length ||
        retired.isConnected ||
        root.querySelectorAll("[data-codex-enhancer-choice]").length !== 1
    )
        throw Error("remount retained a second selectable enhancement");
}

function verifyPopupOwnership({ nativeModeControl }, { createModeMenu }, lifetime) {
    const root = document.createElement("aside");
    root.setAttribute("data-sidebar-navigation-root", "true");
    root.setAttribute("data-codex-enhancer-product-mode", "work");
    root.innerHTML = `<section data-sidebar-primary-navigation="true">
        <button id="native-mode" aria-haspopup="menu" aria-label="切换模式，当前模式：ChatGPT 工作" aria-expanded="true" aria-controls="native-options">ChatGPT 工作</button>
        <div id="native-options" role="menu" aria-labelledby="native-mode">
          <div role="menuitem" tabindex="-1"><b>Codex</b><small>交付项目</small></div>
          <div role="menuitem" tabindex="-1"><header><b>ChatGPT 工作</b><small>探索</small></header><svg></svg></div>
          <div role="menuitem" tabindex="-1">新增的原生选项</div>
        </div>
    </section>`;
    document.body.append(root);
    const menu = root.querySelector('[role="menu"]');
    const button = root.querySelector("button");
    const [codex, work, extra] = menu.children;
    const toggles = [];
    const mode = createModeMenu(
        () => true,
        (value) => toggles.push(value),
    );
    const choice = () => menu.querySelector("[data-codex-enhancer-choice]");
    const verify = (accepted) => {
        const binding = mode.reconcile(root, nativeModeControl());
        if (!!choice() !== accepted || binding !== accepted)
            throw Error("incorrect menu ownership");
    };
    const originalLabel = button.ariaLabel;
    button.ariaLabel = "ChatGPT 工作设置";
    verify(false);
    button.ariaLabel = originalLabel;
    verify(true);
    const retained = choice();
    retained.focus();
    button.ariaLabel = "Switch mode, current mode: ChatGPT Work";
    work.querySelector("b").textContent = "ChatGPT Work";
    verify(true);
    button.ariaLabel = originalLabel;
    work.querySelector("b").textContent = "ChatGPT 工作";
    verify(true);
    if (document.activeElement !== retained || choice() !== retained || toggles.length)
        throw Error("a native locale change displaced the focused menu item or changed modes");
    const key = (value) =>
        document.activeElement.dispatchEvent(
            new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }),
        );
    work.focus();
    if (!key("ArrowDown")) throw Error("keyboard skipped a new native command");
    extra.focus();
    if (key("ArrowDown") || document.activeElement !== choice())
        throw Error("last native command did not reach Enhancer");
    if (key("ArrowUp") || document.activeElement !== extra)
        throw Error("Enhancer did not return to added native option");
    mode.stop();
    menu.setAttribute("aria-labelledby", "someone-else");
    verify(false);
    menu.setAttribute("aria-labelledby", button.id);
    const duplicate = menu.cloneNode(true);
    root.append(duplicate);
    verify(false);
    duplicate.remove();
    root.setAttribute("data-codex-enhancer-product-mode", "unknown");
    verify(false);
    root.setAttribute("data-codex-enhancer-product-mode", "codex");
    verify(false);
    root.setAttribute("data-codex-enhancer-product-mode", "work");
    codex.append(work.querySelector("svg"));
    verify(false);
    work.append(codex.querySelector("svg"));
    extra.append(document.createElement("svg"));
    verify(false);
    extra.lastElementChild.remove();
    const nested = document.createElement("div");
    nested.setAttribute("role", "menu");
    menu.append(nested);
    nested.append(codex, work, extra);
    verify(false);
    nested.replaceWith(codex, work, extra);
    codex.hidden = true;
    verify(false);
    codex.hidden = false;
    verify(true);
    lifetime({ button, menu, root, work, choice, toggles, verify });
    mode.stop();
    root.remove();
}

function verifyModeCaption(button, popup) {
    const [name, logo, arrow] = button.querySelectorAll("i,svg");
    const visible = (node) => getComputedStyle(node).display !== "none";
    const enhanced = () =>
        getComputedStyle(logo.parentElement, "::after").content.includes("Enhancer");
    if (!button.ariaLabel.includes("Enhancer") || !enhanced())
        throw Error("the enhanced window did not start with the Enhancer caption");
    popup.querySelector("[data-codex-enhancer-choice]").click();
    if (!button.ariaLabel.includes("Enhancer") || !enhanced() || visible(logo) || !visible(arrow))
        throw Error("Enhancer label did not follow the native wordmark");
    if (visible(name)) throw Error("a second mode title remained visible");
    popup.firstElementChild.click();
    if (button.ariaLabel !== "Mode: Codex" || enhanced() || !visible(logo) || !visible(name))
        throw Error("native reselection did not restore the trigger");
}

async function verifyModeObserver(receiver, tasks, caption) {
    const panel = document.createElement("div");
    panel.setAttribute("data-sidebar-navigation-root", "true");
    panel.innerHTML = `<div role="navigation">
        <button id="observed-mode" aria-haspopup="menu" aria-expanded="true" aria-label="Mode: Codex" aria-controls="modes"><section><b><i>Codex</i><svg data-no-autosize="true" aria-hidden="true"></svg></b><svg aria-hidden="true"></svg></section></button>
        <div id="modes" role="menu" aria-labelledby="observed-mode">
          <div role="menuitem" tabindex="-1" aria-checked="true">Codex</div>
          <div role="menuitem" tabindex="-1">ChatGPT Work</div>
        </div></div>`;
    receiver.prepend(panel);
    tasks.setAttribute("data-codex-enhancer-product-mode", "codex");
    const button = panel.querySelector("button");
    const popup = panel.querySelector('[role="menu"]');
    const verify = async (expected, reason) => {
        await Promise.resolve();
        if (popup.querySelectorAll("[data-codex-enhancer-choice]").length !== expected)
            throw Error("stale mode observer: " + reason);
    };
    await verify(1, "first mount");
    caption(button, popup);
    button.disabled = true;
    await verify(0, "disabled");
    button.disabled = false;
    await verify(1, "enabled");
    button.hidden = true;
    await verify(0, "hidden");
    button.hidden = false;
    await verify(1, "shown");
    button.parentElement.inert = true;
    await verify(0, "inactive navigation");
    button.parentElement.inert = false;
    await verify(1, "active navigation");
    button.parentElement.ariaHidden = "true";
    await verify(0, "ARIA-hidden navigation");
    button.parentElement.removeAttribute("aria-hidden");
    await verify(1, "ARIA-visible navigation");
    popup.removeAttribute("aria-labelledby");
    await verify(0, "ownership lost");
    popup.setAttribute("aria-labelledby", button.id);
    await verify(1, "ownership restored");
    popup.firstElementChild.ariaChecked = "false";
    await verify(0, "no current mode");
    tasks.removeAttribute("data-codex-enhancer-product-mode");
    panel.remove();
}

const fixture = `<!doctype html>
<meta charset="utf-8">
<title>Enhancer mount fixture</title>
<style>
  .text-conversation-title { font-size: 13px; }
  [class~="font-[510]"] { font-weight: 510; }
  .leading-5 { line-height: 20px; }
  [data-app-shell-surface-backing]::after {
    content:"";position:absolute;inset:0 auto 0 0;width:1px;z-index:45;pointer-events:auto;
  }
  [data-app-shell-main-content-layout]:has(> aside:not([hidden]) > [data-pip-obstacle="thread-summary-panel"])
    > [data-request-input-activity-root] { padding-inline-end: 316px; }
</style>
<div id="row"><button data-sidebar-destination>Conversations</button></div>
<nav id="rail" data-app-navigation-rail>
  <button data-sidebar-destination>Apps</button>
  <div hidden><button data-sidebar-destination>Hidden rail group</button></div>
</nav>
<div data-app-shell-frame style="isolation:isolate;width:1464px;height:600px">
  <div data-app-shell-workspace-row style="position:relative;width:100%;height:100%">
   <div data-app-shell-workspace style="position:relative;isolation:isolate;display:flex;height:100%;width:100%">
    <header data-app-shell-titlebar style="position:absolute;inset:0 0 auto;display:flex;height:36px;z-index:30">
      <div data-app-shell-main-titlebar style="position:absolute;inset:0;display:flex">
        <button id="toggle-side-chat">Side chat</button>
        <button data-thread-summary-panel-toggle aria-expanded="false" aria-controls="summary-popup" style="order:1;margin-left:auto">Summary</button>
        <button type="button" aria-haspopup="menu" aria-expanded="false" style="white-space:nowrap;overflow:hidden">
          <span aria-hidden="true" data-project-icon>⌂</span>
          <span class="text-conversation-title font-[510] leading-5">Example session</span>
        </button>
      </div>
      <div data-app-shell-header-slot="end" style="margin-left:auto;min-width:max-content"></div>
      <div id="tab-header" data-app-shell-focus-area="right-panel" style="position:absolute;inset-inline-end:0" hidden>
        <div id="tab-header-inner">
          <div data-app-shell-tab-strip-controller="right">
            <button id="preview-tab">Existing Codex tab</button>
          </div>
        </div>
      </div>
    </header>
    <div data-app-shell-surface-backing aria-hidden="true" style="position:absolute;inset:0 0 0 260px;pointer-events:none"></div>
    <main data-app-shell-main-surface tabindex="-1" style="position:relative;flex:1;min-width:0;padding-top:36px;box-sizing:border-box">
    <div style="display:flex;height:100%">
      <div data-app-shell-main-content-layout="thread-edge-scroll" style="position:relative;display:flex;flex-direction:column;flex:1;min-width:0;overflow:hidden">
        <div id="conversation" data-app-action-timeline-scroll style="align-self:end;min-width:100%">
          <input aria-label="Main chat message"><button>Send</button>
        </div>
      </div>
      <aside data-app-shell-focus-area="right-panel" style="flex-shrink:0;height:240px" hidden>
        <div><div><div id="side-inner">
          <div data-app-shell-tab-panel-controller="right" data-app-action-timeline-scroll>
            <input aria-label="Side chat message"><button id="side-send">Send side chat</button>
          </div>
        </div></div></div>
      </aside>
    </div>
    </main>
   </div>
  </div>
</div>
<div data-radix-popper-content-wrapper hidden style="position:fixed;left:0;top:0;z-index:50">
  <section id="summary-popup" data-slot="popover-content" data-state="closed" role="dialog"
    style="width:300px;background:white"><div style="width:300px"
      data-pip-obstacle="thread-summary-panel-popover">Summary contents</div></section>
</div>
<output id="result">waiting</output>
<script type="module">
  const row = document.querySelector("#row");
  const rail = document.querySelector("#rail");
  const result = document.querySelector("#result");
  const item = '[data-codex-enhancer-item="session-board"]';
  const page = '[data-codex-enhancer-page="session-board"]';
  const scrim = "[data-codex-enhancer-conversation-scrim]";
  function checkDismissBackdrop(panel) {
    const backdrop = panel.querySelector(scrim);
    if (!backdrop || backdrop.tabIndex !== 0 || !backdrop.getAttribute("aria-label"))
      throw new Error("the conversation backdrop lost keyboard dismissal or its accessible name");
    if (backdrop.textContent.trim())
      throw new Error("the conversation backdrop displayed a text control");
    return backdrop;
  }
  const loading = "[data-codex-enhancer-conversation-loading]";
  const settle = () => new Promise(resolve => setTimeout(resolve, 30));
  async function check(parent, label) {
    await settle();
    const buttons = [...document.querySelectorAll(item)];
    const ok = parent
      ? buttons.length === 1 && parent.contains(buttons[0]) && buttons[0].getClientRects().length
      : buttons.length === 0;
    if (!ok) throw new Error(label);
  }
  try {
    const sources = await (await fetch("/modules.json")).json();
    const dependencies = new Map();
    const modulePath = (name, parent = "./host.js") =>
      new URL(name, new URL(parent, "http://fixture/runtime/")).pathname;
    const requireFrom = parent => name => {
      const path = modulePath(name, parent);
      if (dependencies.has(path)) return dependencies.get(path);
      throw new Error("unexpected module " + name);
    };
    for (const [name, source] of Object.entries(sources)) {
      if (name === "./host.js") continue;
      const exported = {};
      new Function("exports", "require", source)(exported, requireFrom(name));
      dependencies.set(modulePath(name), exported);
    }
    const popupBuild = Object.assign(document.createElement("script"), {
      type: "module",
      src: "/assets/348410.72fffc68ce.js",
    });
    document.head.append(popupBuild);
    const controls = requireFrom("./host.js")("./sidebar-tasks.js");
    const menus = requireFrom("./host.js")("./mode-menu.js");
    const { setLocale } = requireFrom("./host.js")("../i18n/core.js");
    function checkLabels(...entries) {
      const active = document.activeElement;
      const native = document.documentElement.lang;
      for (const [locale, index] of [["zh-CN", 2], ["en-US", 1]]) {
        setLocale(locale);
        if (document.documentElement.lang !== native || active !== document.activeElement)
          throw Error("a UI translation changed the native document or focus");
        for (const entry of entries) {
          const control = entry[0];
          const label = entry[index];
          if (!control.isConnected || control.ariaLabel !== label || control.closest("[lang]")?.lang !== locale ||
              (control.title && control.title !== label))
            throw Error("inconsistent accessible name or tooltip: " + label);
        }
      }
    }
    (${verifyMenuIntegration})(menus, ${verifyReselection}, setLocale);
    (${verifyModeDecoy})(controls, menus);
    (${verifyModeStartup})(controls, menus, ${startupSurface}, ${verifyChoice});
    (${verifyPopupOwnership})(controls, menus, ${verifyPopupLifetime});
    popupBuild.remove();
    const runtime = {};
    new Function("exports", "require", sources["./host.js"])(runtime, requireFrom("./host.js"));
    row.hidden = true;
    const { boardSidebarItem } = requireFrom("./host.js")("../extensions/sidebar-item.js");
    const registration = boardSidebarItem();
    const fallback = runtime.startUiHost({
      async fetchState() { return {items:[registration], autoOpen:false}; },
      subscribe() {},
      proof() {},
    });
    setLocale("zh-CN");
    await check(rail, "missing offline board registration");
    const launcher = document.querySelector(item);
    if (launcher.textContent !== "会话看板" || launcher.title !== "会话看板")
      throw Error("the launcher's language was frozen at registration");
    launcher.click();
    const fallbackPage = document.querySelector(page);
    const back = fallbackPage.querySelector("button");
    back.focus();
    if (back.textContent !== "返回" || fallbackPage.querySelector("p").textContent !== "当前窗口无法挂载会话看板。")
      throw Error("inconsistent Chinese fallback page");
    checkLabels([launcher, "Session board", "会话看板"]);
    if (document.activeElement !== back || back.textContent !== "Back" ||
        fallbackPage.querySelector("h1").textContent !== "Session board" ||
        fallbackPage.querySelector("p").textContent !== "The session board can’t open in this window.")
      throw Error("translating the fallback lost focus or left stale content");
    back.click();
    fallback.stop();
    setLocale("zh-CN");
    if (back.lang !== "en-US" || launcher.lang !== "en-US")
      throw Error("the closed fallback page retained a language listener");
    let closeConversation;
    let openConversation;
    let watchedCloudPage;
    let unmounts = 0;
    const host = runtime.startUiHost({
      async fetchState() {
        return {items: [{id: "session-board", title: "Session Board", route: "/session-board",
          page: {title: "Session Board", body: "Fixture"}}], autoOpen: false};
      },
      subscribe() {},
      proof() {},
      async watchConversation(_target, id) {
        const anchor = document.querySelector('[data-codex-enhancer-conversation-watch="' + id + '"]');
        anchor.setAttribute("data-codex-enhancer-conversation-route", "current");
        return true;
      },
      watchCloudTurn(_target, surface) { watchedCloudPage = surface; },
      mountPage(_id, panel, layout) {
        closeConversation = layout.closeConversation;
        openConversation = async (...args) => (await layout.openConversation(...args)) === "opened";
        const content = document.createElement("div");
        const card = document.createElement("button");
        card.textContent = "Example session";
        card.setAttribute("aria-label", card.textContent);
        content.append(document.createElement("input"), card);
        panel.append(content);
        return () => unmounts++;
      },
    });
    await check(rail, "initial hidden row did not fall back to the visible rail");
    if (document.querySelector(item).title !== "Session Board")
      throw Error("the host replaced another extension's custom title");
    setLocale("en-US");
    document.querySelector(item).click();
    const openPage = document.querySelector(page);
    if (!openPage) throw new Error("rail launcher did not open the page");
    const workspace = document.querySelector("[data-app-shell-workspace]");
    const nativeRow = workspace.closest("[data-app-shell-workspace-row]");
    const conversation = document.querySelector("[data-app-shell-main-surface]");
    const content = document.querySelector("#conversation");
    const sidePanel = document.querySelector("aside");
    const rightTabs = document.querySelector("#tab-header");
    const rightTabsInner = document.querySelector("#tab-header-inner");
    const sideInner = document.querySelector("#side-inner");
    const titlebar = document.querySelector("[data-app-shell-titlebar]");
    const mainHeader = titlebar.querySelector("[data-app-shell-main-titlebar]");
    const summary = titlebar.querySelector("[data-thread-summary-panel-toggle]");
    const rightHeader = titlebar.querySelector('[data-app-shell-header-slot="end"]');
    const toggleSideChat = titlebar.querySelector("button");
    const previewTab = rightTabs.querySelector("button");
    let sideRatio = 0.4;
    function sizeNativePanes() {
      const row = workspace.closest("[data-app-shell-workspace-row]");
      const workspaceWidth = row.clientWidth - (row.querySelector(":scope > aside")?.offsetWidth ?? 0);
      const sideWidth = Math.round(workspaceWidth * sideRatio);
      sidePanel.style.width = sideWidth + "px";
      sideInner.style.width = sideWidth + "px";
      rightTabs.style.width = sideWidth + "px";
      rightTabsInner.style.width = sideWidth + "px";
      rightHeader.style.width = sidePanel.hidden ? "auto" : sideWidth + "px";
      mainHeader.style.insetInlineEnd = sidePanel.hidden ? "0px" : sideWidth + "px";
      const nativeThread = content.parentElement.hasAttribute("data-request-input-activity-root");
      content.style.width = sidePanel.hidden || nativeThread ? "100%" : (workspaceWidth - sideWidth) + "px";
    }
    toggleSideChat.onclick = () => {
      sidePanel.hidden = !sidePanel.hidden;
      rightTabs.hidden = sidePanel.hidden;
      sideRatio = 0.4;
      sizeNativePanes();
    };
    previewTab.onclick = () => {
      sideRatio = 0.48;
      sizeNativePanes();
    };
    window.addEventListener("resize", sizeNativePanes);
    const input = openPage.querySelector("input");
    input.value = "keep the board state";
    const card = openPage.querySelector("div > button");
    card.focus();
    content.querySelector("input").focus();
    if (!conversation.inert || workspace.inert || document.activeElement !== card)
      throw new Error("the covered native conversation can steal focus from the board");
    const fullWidth = openPage.getBoundingClientRect().width;
    const boardRect = openPage.getBoundingClientRect();
    const near = (first, second) => Math.abs(first - second) < 1;
    const fixedMargins = (bounds, board) =>
      near(bounds.left - board.left, 24) && near(board.right - bounds.right, 72) &&
      near(bounds.top - board.top, 24) && near(board.bottom - bounds.bottom, 24);
    const obsolete = await openConversation(async () => {
      throw new Error("an obsolete draft claimed the native composer");
    }, card, { draft: "todo" });
    if (obsolete || openPage.querySelector(loading))
      throw new Error("an obsolete draft reached native navigation");
    let draftClosed = 0;
    const draft = openConversation(() => Promise.resolve(), card, {
      draft: "new",
      closed: () => draftClosed++,
    });
    const draftShell = openPage.querySelector(loading);
    checkLabels([draftShell, "Opening session", "正在打开会话"],
      [openPage.querySelector(scrim), "Close session", "关闭会话"]);
    draftShell.getAnimations()[0].finish();
    const draftDestination = draftShell.getBoundingClientRect();
    await settle();
    if (!openPage.contains(draftShell) || draftShell.hasChildNodes() || openPage.style.clipPath)
      throw new Error("the draft popup was not blank while waiting for its editor");
    const draftEditor = document.createElement("div");
    draftEditor.className = "ProseMirror";
    draftEditor.contentEditable = "true";
    content.append(draftEditor);
    if (!await draft || openPage.contains(draftShell) || document.activeElement !== draftEditor)
      throw new Error("the draft did not replace its loading popup and focus the editor");
    const draftRect = conversation.getBoundingClientRect();
    const titlebarRect = titlebar.getBoundingClientRect();
    if (!fixedMargins(draftDestination, boardRect) || !near(titlebarRect.top, draftDestination.top) ||
        !near(draftRect.left, draftDestination.left) || !near(draftRect.right, draftDestination.right) ||
        !near(draftRect.bottom, draftDestination.bottom) || !near(titlebarRect.top, draftRect.top) ||
        !near(titlebarRect.bottom, content.getBoundingClientRect().top))
      throw new Error("the draft popup moved when the native composer replaced the loading shell");
    const backdrop = openPage.querySelector(scrim);
    const middleX = boardRect.left + boardRect.width / 2;
    const middleY = boardRect.top + boardRect.height / 2;
    const outside = [
      [boardRect.left + 8, middleY], [boardRect.right - 8, middleY],
      [middleX, boardRect.top + 8], [middleX, boardRect.bottom - 8],
      [draftRect.left + 1, draftRect.top + 1],
    ];
    if (!outside.every(([x, y]) => backdrop?.contains(document.elementFromPoint(x, y))) ||
        !input.parentElement.inert)
      throw new Error("the board is still interactive behind the conversation");
    function isClickable(control) {
      const bounds = control.getBoundingClientRect();
      return control.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2));
    }
    if (!isClickable(toggleSideChat)) {
      const bounds = toggleSideChat.getBoundingClientRect();
      const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
      throw new Error("native titlebar controls are covered by " + hit?.outerHTML.slice(0, 170));
    }
    function checkNativeSplit(label, summaryGap = 0) {
      const surface = conversation.getBoundingClientRect();
      const mainBounds = content.getBoundingClientRect();
      const sideBounds = sidePanel.getBoundingClientRect();
      if (!near(mainBounds.left, surface.left) || !near(mainBounds.right + summaryGap, sideBounds.left))
        throw new Error(label + " clips the main chat " + JSON.stringify({surface, mainBounds, sideBounds}));
      if (sideBounds.right !== surface.right || sideBounds.width === 0 || !isClickable(previewTab) ||
          !isClickable(content.querySelector("input")) || !isClickable(sidePanel.querySelector("button")))
        throw new Error(label + " blocks the native chat controls");
    }
    toggleSideChat.click();
    await settle();
    checkNativeSplit("opening side chat");
    sidePanel.querySelector("input").value = "side chat draft";
    previewTab.click();
    await settle();
    checkNativeSplit("switching to a native tab");
    toggleSideChat.click();
    await settle();
    if (!near(content.getBoundingClientRect().width, draftRect.width))
      throw new Error("hiding native tabs did not return the full width to the main chat");
    toggleSideChat.click();
    const frame = nativeRow.parentElement;
    const originalWorkspaceWidth = frame.style.width;
    frame.style.width = "360px";
    window.dispatchEvent(new Event("resize"));
    const narrowDraft = conversation.getBoundingClientRect();
    const narrowTitlebar = titlebar.getBoundingClientRect();
    const narrowBoard = openPage.getBoundingClientRect();
    if (!near(narrowDraft.top, narrowTitlebar.top) || narrowDraft.left < narrowBoard.left ||
        narrowDraft.right + 20 + 36 > narrowBoard.right)
      throw new Error("the draft popup did not leave room for the controls on resize");
    const backing = workspace.querySelector("[data-app-shell-surface-backing]");
    const line = backing.getBoundingClientRect().left + 0.5;
    if (!conversation.contains(document.elementFromPoint(line, narrowDraft.top + 120)))
      throw new Error("the native background border overlaps the floating conversation");
    checkNativeSplit("resizing with the side chat open");
    document.elementFromPoint(narrowBoard.left + 8, narrowDraft.top + 120).click();
    if (openPage.querySelector(scrim) || input.parentElement.inert || document.activeElement !== card ||
        draftClosed !== 1)
      throw new Error("backdrop click did not dismiss the conversation and restore board focus");
    frame.style.width = originalWorkspaceWidth;
    window.dispatchEvent(new Event("resize"));
    if (openPage.getBoundingClientRect().width !== fullWidth ||
        conversation.getBoundingClientRect().left !== openPage.getBoundingClientRect().left ||
        input.value !== "keep the board state" || unmounts !== 0)
      throw new Error("dismissing the popup did not preserve the board layout and state");
    if (!sidePanel.getClientRects().length || !rightTabs.getClientRects().length ||
        sidePanel.querySelector("input").value !== "side chat draft" ||
        getComputedStyle(content).width !== content.style.width ||
        getComputedStyle(titlebar).position === "fixed" || getComputedStyle(backing).isolation !== "auto")
      throw new Error("dismissing the popup did not restore the existing native tab layout");
    toggleSideChat.click();
    draftEditor.remove();
    const cardRect = card.getBoundingClientRect();
    card.focus();
    const opened = openConversation(() => Promise.resolve(), card);
    checkDismissBackdrop(openPage);
    const shell = openPage.querySelector(loading);
    if (!shell || !input.parentElement.inert || openPage.style.clipPath)
      throw new Error("loading did not keep the native conversation covered");
    const nativeTitle = titlebar.querySelector(".text-conversation-title");
    const nativeIcon = titlebar.querySelector("[data-project-icon]");
    const nativeMenu = nativeTitle.closest("button");
    const titleFont = getComputedStyle(nativeTitle).font;
    if (shell.hasChildNodes() || !shell.getAttribute("aria-label"))
      throw new Error("the loading popup was not blank or lacked an accessible name");
    const motion = shell.getAnimations()[0];
    motion.pause();
    motion.currentTime = 0;
    const start = shell.getBoundingClientRect();
    motion.currentTime = 120;
    const midway = shell.getBoundingClientRect();
    motion.finish();
    const destination = shell.getBoundingClientRect();
    if (!["left", "top", "width", "height"].every(key => near(start[key], cardRect[key])) ||
        midway.width <= start.width || midway.width >= destination.width ||
        midway.height <= start.height || midway.height >= destination.height)
      throw new Error("the window did not expand from the card");
    await settle();
    if (!openPage.contains(shell)) throw new Error("the shell disappeared before the native transcript rendered");
    content.setAttribute("data-thread-find-target", "conversation");
    if (!await opened || openPage.contains(shell))
      throw new Error("the native conversation did not replace the loading shell");
    const centeredTitlebar = titlebar.getBoundingClientRect();
    const centeredSurface = conversation.getBoundingClientRect();
    const titleOffset = nativeMenu.getBoundingClientRect().left - centeredTitlebar.left;
    if (getComputedStyle(nativeTitle).font !== titleFont ||
        getComputedStyle(nativeTitle).clipPath !== "none" ||
        !nativeTitle.getClientRects().length || !nativeIcon.getClientRects().length)
      throw new Error("the ready popup did not show the native title and project icon intact");
    nativeMenu.onclick = () => nativeMenu.setAttribute("aria-expanded", "true");
    if (!isClickable(nativeMenu)) throw new Error("the native conversation menu cannot be reached");
    nativeMenu.click();
    if (nativeMenu.getAttribute("aria-expanded") !== "true")
      throw new Error("the native conversation menu did not open");
    nativeMenu.setAttribute("aria-expanded", "false");
    if (!fixedMargins(destination, boardRect) ||
        !near(centeredTitlebar.left, destination.left) || !near(centeredTitlebar.top, destination.top) ||
        !near(centeredSurface.right, destination.right) || !near(centeredSurface.bottom, destination.bottom))
      throw new Error("the handoff moved the conversation window");
    content.style.paddingTop = "32px";
    const summaryPopup = document.querySelector("#summary-popup");
    const popupWrapper = summaryPopup.parentElement;
    function positionSummary() {
      const anchor = summary.getBoundingClientRect();
      popupWrapper.style.transform = "translate(" + (anchor.right - 300) + "px," + (anchor.bottom + 8) + "px)";
    }
    summary.onclick = () => {
      const opening = summary.getAttribute("aria-expanded") === "false";
      positionSummary();
      popupWrapper.hidden = !opening;
      summary.setAttribute("aria-expanded", String(opening));
      summaryPopup.setAttribute("data-state", opening ? "open" : "closed");
    };
    function checkSummary(withTabs) {
      const body = conversation.getBoundingClientRect();
      const chat = content.getBoundingClientRect();
      const shown = summaryPopup.getBoundingClientRect();
      const end = withTabs ? sidePanel.getBoundingClientRect().left : body.right;
      if (!near(shown.right, summary.getBoundingClientRect().right) || !near(shown.right, end) ||
          !near(chat.right, end) || !near(shown.top, summary.getBoundingClientRect().bottom + 8) ||
          !near(shown.width, summaryPopup.firstElementChild.getBoundingClientRect().width) ||
          !isClickable(summaryPopup.firstElementChild) || !isClickable(summary) ||
          !isClickable(content.querySelector("input")))
        throw new Error("the floating window displaced the native summary popover " +
          JSON.stringify({chat, shown, end}));
      if (withTabs) {
        checkNativeSplit("opening the summary with native tabs");
        if (!near(end, mainHeader.getBoundingClientRect().right) ||
            !near(end, rightTabs.getBoundingClientRect().left))
          throw new Error("the summary misaligned the tab strip and its panel");
      }
      return shown;
    }
    summary.click();
    await settle();
    const summaryOnly = checkSummary(false);
    if (!near(summaryOnly.width, 300) ||
        !near(conversation.getBoundingClientRect().width, centeredSurface.width) ||
        !near(content.getBoundingClientRect().width, centeredSurface.width))
      throw new Error("opening the summary popover resized the conversation");
    summary.click();
    await settle();
    if (!near(conversation.getBoundingClientRect().width, centeredSurface.width) ||
        summaryPopup.getClientRects().length)
      throw new Error("closing the summary did not restore the conversation");
    toggleSideChat.click();
    sideRatio = 0.74;
    sizeNativePanes();
    await settle();
    checkNativeSplit("opening an oversized native tab in the centered window");
    const expanded = conversation.getBoundingClientRect();
    const split = sidePanel.getBoundingClientRect();
    if (!near(expanded.width, centeredSurface.width) || !near(split.width, Math.round(expanded.width * sideRatio)) ||
        !near(rightHeader.getBoundingClientRect().width, parseFloat(rightHeader.style.width)) ||
        !near(split.left, mainHeader.getBoundingClientRect().right) ||
        !near(split.left, rightTabs.getBoundingClientRect().left) ||
        !near(split.width, sideInner.getBoundingClientRect().width) ||
        !near(split.width, rightTabsInner.getBoundingClientRect().width))
      throw new Error("the floating frame overrode the native split or misaligned the header");
    summary.click();
    await settle();
    checkSummary(true);
    if (getComputedStyle(content).scrollbarWidth !== "none" ||
        getComputedStyle(sideInner.firstElementChild).scrollbarWidth === "none")
      throw new Error("the main transcript scrollbar was not hidden independently of the native tab");
    const longTranscript = document.createElement("div");
    longTranscript.style.height = "260px";
    content.append(longTranscript);
    content.style.height = "90px";
    content.style.overflowY = "auto";
    const transcript = content.getBoundingClientRect();
    const x = transcript.left + transcript.width / 2;
    const y = transcript.top + transcript.height / 2;
    if (!content.contains(document.elementFromPoint(x, y)) || content.clientWidth !== content.offsetWidth)
      throw new Error("the transcript is covered or its scrollbar still occupies space");
    const boardList = document.createElement("div");
    boardList.style.cssText = "height:300px;overflow:auto;background:Canvas";
    boardList.innerHTML = '<div style="height:900px"></div>';
    openPage.firstElementChild.append(boardList);
    boardList.scrollTop = 135;
    await settle();
    if (boardList.scrollTop !== 135) throw new Error("the covered list is not scrolled");
    const beforeWheel = content.scrollTop;
    await new Promise(resolve => {
      window.wheelPoint = {x, y};
      const timer = setTimeout(resolve, 4000);
      content.addEventListener("scroll", () => { clearTimeout(timer); resolve(); }, {once: true});
    });
    if (content.scrollTop <= beforeWheel || boardList.scrollTop !== 135)
      throw new Error("the mouse wheel did not scroll the floating transcript independently of the board");
    boardList.remove();
    longTranscript.remove();
    content.style.removeProperty("height");
    content.style.removeProperty("overflow-y");
    if (!near(conversation.getBoundingClientRect().width, expanded.width) ||
        !near(sidePanel.getBoundingClientRect().width, split.width))
      throw new Error("the summary popover resized the window or the native tab strip");
    frame.style.width = "900px";
    window.dispatchEvent(new Event("resize"));
    await settle();
    positionSummary();
    if (!near(checkSummary(true).width, summaryOnly.width))
      throw new Error("a narrow window overrode the native popover width");
    summary.click();
    await settle();
    checkNativeSplit("resizing the centered window with native tabs open");
    if (!near(sidePanel.getBoundingClientRect().width, Math.round(conversation.clientWidth * sideRatio)))
      throw new Error("resizing the floating window changed the native split ratio");
    frame.style.width = originalWorkspaceWidth;
    window.dispatchEvent(new Event("resize"));
    if (!near(conversation.getBoundingClientRect().width, expanded.width))
      throw new Error("closing the summary changed the native tab split at its original size");
    toggleSideChat.click();
    await settle();
    if (!near(conversation.getBoundingClientRect().width, centeredSurface.width))
      throw new Error("closing native tabs did not restore the single-pane width");
    content.style.removeProperty("padding-top");
    const threadRoot = document.createElement("div");
    threadRoot.setAttribute("data-request-input-activity-root", "true");
    threadRoot.style.boxSizing = "border-box";
    content.before(threadRoot);
    threadRoot.append(content);
    const threadInput = content.querySelector("input");
    threadInput.style.cssText = "width:100%;box-sizing:border-box";
    const inlineSummary = document.createElement("aside");
    inlineSummary.style.cssText = "position:absolute;top:60px;right:0;width:308px;padding-right:8px;box-sizing:border-box";
    inlineSummary.innerHTML = '<div data-pip-obstacle="thread-summary-panel" style="width:300px;max-width:100%">Inline summary</div>';
    threadRoot.after(inlineSummary);
    summary.removeAttribute("aria-expanded");
    summary.setAttribute("aria-pressed", "false");
    inlineSummary.hidden = true;
    summary.onclick = () => {
      const opening = inlineSummary.hidden;
      inlineSummary.hidden = !opening;
      summary.setAttribute("aria-pressed", String(opening));
    };
    function checkInlineSummary(label) {
      const chat = content.getBoundingClientRect();
      const composer = threadInput.getBoundingClientRect();
      const inlineCard = inlineSummary.firstElementChild;
      const shown = inlineCard.getBoundingClientRect();
      const end = sidePanel.hidden
        ? conversation.getBoundingClientRect().right
        : sidePanel.getBoundingClientRect().left;
      if (!near(shown.width, 300) || !near(chat.right + 8, shown.left) || !near(composer.right, chat.right) ||
          !near(shown.right + 8, end) || !isClickable(inlineCard) || !isClickable(threadInput))
        throw new Error(label + " misplaced the chat or summary " + JSON.stringify({chat, composer, shown, end}));
      if (!sidePanel.hidden) checkNativeSplit(label, shown.width + 16);
      return chat.width;
    }
    summary.click();
    toggleSideChat.click();
    await settle();
    const inlineSplitWidth = checkInlineSummary("opening native tabs after the inline summary");
    summary.click();
    await settle();
    checkNativeSplit("closing the inline summary with native tabs open");
    toggleSideChat.click();
    await settle();
    toggleSideChat.click();
    await settle();
    summary.click();
    await settle();
    if (!near(checkInlineSummary("opening the inline summary after native tabs"), inlineSplitWidth))
      throw new Error("opening the inline summary in reverse order changed the split");
    toggleSideChat.click();
    await settle();
    if (!near(conversation.getBoundingClientRect().width, centeredSurface.width) ||
        !near(checkInlineSummary("closing native tabs with the inline summary open"), centeredSurface.width - 316))
      throw new Error("closing native tabs did not restore the inline summary layout");
    for (const width of [620, 900, 1100, 1440, 2560]) {
      frame.style.width = width + "px";
      window.dispatchEvent(new Event("resize"));
      await settle();
      checkInlineSummary("resizing with the inline summary to " + width + "px");
    }
    frame.style.width = originalWorkspaceWidth;
    window.dispatchEvent(new Event("resize"));
    summary.click();
    await settle();
    if (!near(conversation.getBoundingClientRect().width, centeredSurface.width) ||
        !near(content.getBoundingClientRect().width, centeredSurface.width) ||
        !near(threadInput.getBoundingClientRect().width, centeredSurface.width))
      throw new Error("closing the inline summary did not restore the single-pane width");
    threadInput.removeAttribute("style");
    inlineSummary.remove();
    threadRoot.replaceWith(content);
    conversation.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}));
    if (openPage.querySelector(scrim)) throw new Error("Escape did not dismiss the conversation");
    if (document.activeElement !== card) throw new Error("closing did not focus the originating card");
    if (getComputedStyle(content).scrollbarWidth === "none")
      throw new Error("closing the floating window did not restore the native scrollbar");
    content.removeAttribute("data-thread-find-target");
    const composer = content.querySelector("input");
    composer.setAttribute("data-thread-find-composer", "");
    const emptyConversation = openConversation(() => Promise.resolve(), card);
    const emptyShell = openPage.querySelector(loading);
    const stalledMotion = emptyShell.getAnimations()[0];
    const stalledScrim = openPage.querySelector(scrim).getAnimations()[0];
    stalledMotion.pause();
    stalledScrim.pause();
    const openedWhilePaused = await Promise.race([
      emptyConversation,
      new Promise(resolve => setTimeout(() => resolve(false), 900)),
    ]);
    if (!openedWhilePaused || emptyShell.isConnected)
      throw new Error("a paused animation blocked a conversation with a ready composer");
    if (stalledMotion.playState !== "idle" || stalledScrim.playState !== "idle")
      throw new Error("opening the ready composer left a paused entrance animation");
    closeConversation();
    if (openPage.querySelector(scrim) || document.activeElement !== card)
      throw new Error("closing the conversation did not restore board focus");
    composer.removeAttribute("data-thread-find-composer");
    const headerGroup = document.createElement("div");
    headerGroup.append(document.createElement("div"));
    rightHeader.append(headerGroup);
    const readingHistory = document.createElement("div");
    readingHistory.style.height = "1800px";
    content.append(readingHistory);
    content.setAttribute("data-thread-find-target", "conversation");
    const startHeader = document.createElement("div");
    startHeader.setAttribute("data-app-shell-header-slot", "start");
    startHeader.style.width = "340px";
    const nativeNavigation = document.createElement("button");
    nativeNavigation.textContent = "Native back";
    startHeader.append(nativeNavigation);
    titlebar.prepend(startHeader);
    mainHeader.style.insetInlineStart = "340px";
    const nativeContentStyle = content.style.cssText;
    content.style.cssText = "height:100%;width:100%;overflow-y:auto";
    const operations = [];
    let updateTools;
    const cardOpened = openConversation({
      openCard: async () => ({
        accountId: "account", userId: "user", hostId: "local", threadId: "thread",
      }),
      findCardTrigger: () => input.parentElement.querySelector("button"),
    }, card, { tools(target, update) {
      if (target.threadId !== "thread") throw Error("unexpected toolbar target");
      updateTools = update;
      update({
        url: "codex://threads/thread",
        archive: () => operations.push("archive"),
      });
      return () => operations.push("stop");
    } });
    openPage.querySelector(loading).getAnimations()[0].finish();
    if (!await cardOpened) throw new Error("the native session card did not open");
    const toggleLayout = document.querySelector("[data-codex-enhancer-conversation-toggle]");
    if (!toggleLayout) throw new Error("the native session card did not get a layout control");
    const capsule = toggleLayout.parentElement;
    const closeLayout = capsule.querySelector("[data-codex-enhancer-conversation-close]");
    const link = capsule.querySelector("[data-codex-enhancer-conversation-link]");
    const archive = capsule.querySelector("[data-codex-enhancer-conversation-archive]");
    if (!link || !archive || !isClickable(link) || !isClickable(archive))
      throw Error("missing floating session actions");
    checkLabels([capsule, "Session window", "会话窗口"],
      [toggleLayout, "Expand session", "展开会话"], [closeLayout, "Close session", "关闭会话"],
      [archive, "Archive session", "归档会话"], [link, "Copy session link", "复制会话链接"]);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async url => operations.push(url),
    } });
    link.click();
    await settle();
    archive.dispatchEvent(new PointerEvent("pointerdown"));
    checkLabels([link, "Session link copied", "已复制会话链接"]);
    archive.dispatchEvent(new MouseEvent("click", { detail: 1 }));
    if (operations.join() !== "codex://threads/thread,archive")
      throw Error("floating session action failed");
    navigator.clipboard.writeText = async () => { throw Error("denied"); };
    link.click();
    await settle();
    const manual = capsule.querySelector("input");
    if (!manual || manual.value !== "codex://threads/thread" || manual.selectionEnd !== manual.value.length)
      throw Error("clipboard failure lost manual copy");
    manual.setSelectionRange(2, 9);
    checkLabels([manual, "Copy the session link manually", "请手动复制会话链接"]);
    if (manual.selectionStart !== 2 || manual.selectionEnd !== 9 || document.activeElement !== manual)
      throw Error("translating manual copy reset the selected range");
    updateTools({});
    checkLabels([link, "Session link unavailable", "会话链接暂不可用"],
      [archive, "Archiving unavailable", "当前无法归档会话"]);
    if (manual.isConnected) throw Error("revoked link remained visible");
    archive.click();
    link.click();
    if (operations.length !== 2 || !archive.disabled || !link.disabled)
      throw Error("revoked floating session actions stayed active");
    delete navigator.clipboard;
    const initialSummary = summary.getBoundingClientRect();
    function checkCapsule() {
      const frame = conversation.getBoundingClientRect();
      const bar = capsule.getBoundingClientRect();
      const upper = closeLayout.getBoundingClientRect();
      const lower = toggleLayout.getBoundingClientRect();
      if (capsule.parentElement !== document.body || !near(bar.top, frame.top) ||
          !near(bar.left - frame.right, 20) || !near(frame.width, centeredSurface.width) ||
          !near(upper.left, lower.left) || upper.bottom > lower.top || !isClickable(closeLayout) ||
          !isClickable(toggleLayout) || document.elementFromPoint(bar.left - 10, bar.top + 18) !== capsule ||
          !near(summary.getBoundingClientRect().left, initialSummary.left) || !isClickable(summary))
        throw new Error("the floating controls or summary moved or became unreachable");
    }
    checkCapsule();
    const dock = document.createElement("aside");
    dock.setAttribute("data-app-shell-focus-area", "right-panel");
    dock.style.width = "300px";
    sidePanel.before(dock);
    const mainPane = document.createElement("div");
    mainPane.setAttribute("data-app-shell-main-pane", "");
    mainPane.innerHTML = '<div><div data-app-shell-focus-area="main"></div></div>';
    mainPane.firstChild.style.width = (nativeRow.clientWidth - dock.offsetWidth) + "px";
    content.before(mainPane);
    mainPane.firstChild.firstChild.append(content);
    rightHeader.style.width = "0px";
    summary.setAttribute("aria-pressed", "true");
    await settle();
    checkCapsule();
    if (getComputedStyle(rightHeader).minWidth !== "max-content" ||
        !near(content.getBoundingClientRect().right, dock.getBoundingClientRect().left))
      throw new Error("a docked summary was treated like a tab strip");
    dock.remove();
    mainPane.replaceWith(content);
    summary.setAttribute("aria-pressed", "false");
    rightHeader.remove();
    await settle();
    checkCapsule();
    if (!isClickable(nativeNavigation) || !isClickable(nativeMenu) ||
        !near(nativeMenu.getBoundingClientRect().left - titlebar.getBoundingClientRect().left, titleOffset + 340))
      throw new Error("the floating frame altered native header slots");
    toggleLayout.click();
    if (!isClickable(toggleLayout) || !closeLayout.hidden)
      throw new Error("focus mode without a native end slot lost the restore button");
    checkLabels([toggleLayout, "Restore window", "还原到浮窗"]);
    rightHeader.style.width = "auto";
    rightTabs.before(rightHeader);
    if (!nativeNavigation.getClientRects().length || getComputedStyle(mainHeader).insetInlineStart !== "340px")
      throw new Error("expanding the conversation did not restore the native header");
    const renameDialog = document.createElement("dialog");
    document.body.append(renameDialog);
    renameDialog.showModal();
    titlebar.setAttribute("aria-hidden", "true");
    await settle();
    const escape = new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true});
    renameDialog.dispatchEvent(escape);
    if (escape.defaultPrevented || !openPage.inert || !toggleLayout.isConnected)
      throw new Error("the native dialog did not retain Escape priority and the expanded layout");
    renameDialog.remove();
    titlebar.removeAttribute("aria-hidden");
    toggleLayout.click();
    const floatingTop = content.scrollHeight - content.clientHeight - 12;
    content.style.overflowAnchor = "none";
    content.scrollTop = floatingTop;
    toggleLayout.click();
    await settle();
    if (!openPage.inert || content.scrollTop >= floatingTop)
      throw new Error("the expanded viewport did not clamp the test scroll position");
    toggleLayout.click();
    await settle();
    if (openPage.inert || content.scrollTop !== floatingTop)
      throw new Error("restoring the floating layout lost the near-end reading position");
    toggleLayout.click();
    await settle();
    content.scrollTop -= 150;
    const newReadingTop = content.scrollTop;
    toggleLayout.click();
    await settle();
    if (content.scrollTop !== newReadingTop)
      throw new Error("restoring the floating layout replaced the new reading position");
    const refreshedCard = card.cloneNode(true);
    card.replaceWith(refreshedCard);
    closeConversation();
    if (operations.at(-1) !== "stop") throw Error("toolbar outlived route");
    if (document.activeElement !== refreshedCard)
      throw new Error("closing the floating layout did not focus the refreshed card");
    if (!nativeNavigation.getClientRects().length || getComputedStyle(mainHeader).insetInlineStart !== "340px")
      throw new Error("closing the floating layout did not restore the native header");
    startHeader.remove();
    mainHeader.style.removeProperty("inset-inline-start");
    refreshedCard.replaceWith(card);
    headerGroup.remove();
    readingHistory.remove();
    content.removeAttribute("data-thread-find-target");
    content.style.cssText = nativeContentStyle;
    const cloudThreadId = "12345678-0000-4000-8000-000000000002";
    const previousCloudMarker = document.createElement("div");
    previousCloudMarker.setAttribute("data-above-composer-conversation-id", "chatgpt:12345678-0000-4000-8000-000000000001");
    const cloudMarker = document.createElement("div");
    cloudMarker.setAttribute("data-above-composer-conversation-id", "chatgpt:" + cloudThreadId);
    conversation.setAttribute("data-app-shell-active-page", "true");
    content.setAttribute("data-thread-find-target", "conversation");
    content.setAttribute("data-app-shell-focus-area", "main");
    content.append(previousCloudMarker);
    const sideWasHidden = sidePanel.hidden;
    sidePanel.hidden = false;
    sidePanel.append(cloudMarker);
    const cloudOpening = openConversation({
      openCard: async () => ({
        cloud: true, accountId: "account", userId: "user", threadId: cloudThreadId, projectId: null,
      }),
    }, card);
    await settle();
    checkDismissBackdrop(openPage);
    if (!openPage.querySelector(loading) || watchedCloudPage)
      throw new Error("the cloud card opened with the previous conversation still displayed");
    const skeleton = document.createElement("div");
    skeleton.setAttribute("data-thread-opening-skeleton", "");
    skeleton.style.height = "10px";
    previousCloudMarker.remove();
    content.append(cloudMarker, skeleton);
    sidePanel.hidden = sideWasHidden;
    await settle();
    if (!openPage.querySelector(loading) || watchedCloudPage)
      throw new Error("the cloud card treated the target skeleton as a loaded conversation");
    skeleton.remove();
    if (!await cloudOpening || watchedCloudPage !== conversation ||
        openPage.querySelector(loading) || document.activeElement !== conversation)
      throw new Error("the cloud card did not open and watch the displayed App conversation");
    closeConversation();
    if (document.activeElement !== card || openPage.querySelector(scrim))
      throw new Error("closing the cloud conversation did not restore its card focus");
    cloudMarker.remove();
    conversation.removeAttribute("data-app-shell-active-page");
    content.removeAttribute("data-app-shell-focus-area");
    content.removeAttribute("data-thread-find-target");
    let completeNavigation;
    let openingAttempt;
    const canceled = openConversation({
      openCard(attempt) {
        openingAttempt = attempt;
        return new Promise(resolve => { completeNavigation = resolve; });
      },
    }, card);
    openPage.querySelector(loading).getAnimations()[0].finish();
    const openingScrim = openPage.querySelector(scrim);
    if (openingScrim.getAttribute("data-codex-enhancer-conversation-watch") !== openingAttempt?.id)
      throw new Error("the pending open did not own the native route");
    openPage.querySelector(scrim).click();
    const dismissed = await Promise.race([canceled, settle().then(() => "pending")]);
    if (dismissed !== false || !openingAttempt.signal.aborted || openingScrim.isConnected)
      throw new Error("closing the pending card did not release its navigation immediately");
    completeNavigation();
    if (await canceled || openPage.querySelector(loading) || openPage.querySelector(scrim))
      throw new Error("a dismissed conversation reopened after navigation completed");
    const navigationError = new Error("navigation failed");
    const failure = await openConversation(() => Promise.reject(navigationError), card).catch(error => error);
    if (failure !== navigationError || openPage.querySelector(loading) || input.parentElement.inert)
      throw new Error("a failed navigation did not restore the board");
    row.hidden = false;
    await check(row, "visible row did not inherit one launcher");
    if (document.querySelector(page) !== openPage) throw new Error("changing mounts replaced the page");
    row.style.visibility = "hidden";
    await check(rail, "invisible row did not return the launcher to the rail");
    row.style.visibility = "visible";
    row.setAttribute("aria-hidden", "true");
    await check(rail, "aria-hidden row was treated as usable");
    rail.setAttribute("inert", "");
    await check(null, "inert rail retained an inaccessible launcher");
    rail.removeAttribute("inert");
    await check(rail, "restored rail did not regain the launcher");
    const retiring = openConversation(() => Promise.resolve(), card, {
      closed: () => document.querySelector(item).click(),
    });
    openPage.remove();
    await settle();
    const replacement = document.querySelector(page);
    if (await retiring || !replacement || replacement === openPage || unmounts !== 1)
      throw new Error("a retiring page removed the replacement opened by its close callback");
    const stopping = openConversation(() => Promise.resolve(), replacement.querySelector("button"));
    host.stop();
    if (await stopping || unmounts !== 2 || getComputedStyle(conversation).position === "fixed" ||
        document.querySelector(scrim) || conversation.inert)
      throw new Error("host stop did not restore the original native layout");
    window.dispatchEvent(new Event("resize"));
    await check(null, "stopped host retained a launcher");
    const left = document.createElement("aside");
    left.style.cssText = "width:340px;flex-shrink:0";
    left.innerHTML = "<div data-app-action-sidebar-scroll></div>";
    nativeRow.removeAttribute("data-app-shell-workspace-row");
    workspace.setAttribute("data-app-shell-workspace-row", "");
    workspace.prepend(left);
    content.parentElement.removeAttribute("data-app-shell-main-content-layout");
    content.parentElement.setAttribute("data-app-shell-main-pane", "");
    rightHeader.removeAttribute("data-app-shell-header-slot");
    titlebar.style.left = left.style.width;
    const nativePage = document.createElement("div");
    nativePage.setAttribute("data-app-shell-page-surface", "");
    nativePage.style.cssText = "display:flex;flex:1;min-width:0";
    const nativePane = document.createElement("div");
    nativePane.style.cssText = "display:flex;flex:1;min-width:0;clip-path:inset(0)";
    conversation.replaceWith(nativePage);
    nativePage.append(nativePane);
    nativePane.append(conversation);
    const expand = document.createElement("button");
    let openWideConversation;
    let protectWideArchive;
    const { watchWorkspaceRoute, watchConversationRoute, navigateBesideBoard, workspaceWatch } =
      requireFrom("./host.js")("../extensions/desktop/conversation-route.js");
    const archiveTarget = {hostId: "local", threadId: "archived-card"};
    const routeListeners = new Set();
    function publishRoute(state) {
      router.state = state;
      for (const listener of [...routeListeners]) listener(state);
    }
    let allowWorkspaceWatch;
    const startWorkspaceWatch = new Promise(resolve => { allowWorkspaceWatch = resolve; });
    const router = {
      state: {location: {pathname: "/local/archived-card", search: "?hostId=local"}},
      subscribe(callback) { routeListeners.add(callback); return () => routeListeners.delete(callback); },
    };
    let unguarded = 0;
    function beforeHost(event) {
      if (event.key === "Escape" && !event.target.closest("[data-codex-escape-boundary]")) unguarded++;
    }
    window.addEventListener("keydown", beforeHost, true);
    const wideHost = runtime.startUiHost({
      async fetchState() {
        return {items: [{id: "session-board", title: "Session Board", route: "/session-board",
          page: {title: "Session Board", body: "Fixture"}}], autoOpen: false};
      },
      subscribe() {},
      proof() {},
      async watchWorkspace(id) {
        await startWorkspaceWatch;
        return watchWorkspaceRoute(router, id);
      },
      async watchConversation(target, id) {
        if (target.threadId === "unverifiable") return false;
        return watchConversationRoute(router, target, id);
      },
      mountTasks({ container }, open) {
        container.attachShadow({mode:"open"}).append(document.createElement("slot"));
        container.append(expand);
        expand.onclick = () => open(expand);
        return () => { expand.onclick = null; };
      },
      mountPage(_id, panel, layout) {
        const { collapse } = layout;
        const open = async (...args) => (await layout.openConversation(...args)) === "opened";
        openWideConversation = open;
        protectWideArchive = layout.navigation.protectArchive;
        const content = document.createElement("div");
        const root = content.attachShadow({mode:"open"});
        const button = document.createElement("button");
        button.id = "board-collapse";
        button.onclick = collapse;
        root.append(button);
        panel.append(content);
        return () => content.remove();
      },
    });
    await settle();
    threadInput.value = "unsent";
    expand.click();
    const covered = document.querySelector(page);
    const boardRoot = covered.firstElementChild.shadowRoot;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const slide = covered.getAnimations()[0];
      if (!slide) throw new Error("missing drawer slide");
      slide.pause();
      slide.currentTime = 0;
      if (covered.getBoundingClientRect().right > workspace.getBoundingClientRect().left + 1)
        throw new Error("drawer did not start off the left edge");
      slide.currentTime = slide.effect.getTiming().duration / 2;
      const edge = covered.getBoundingClientRect().right;
      if (edge <= workspace.getBoundingClientRect().left || edge >= workspace.getBoundingClientRect().right)
        throw new Error("drawer did not slide across the workspace");
    }
    if (covered.getBoundingClientRect().width !== workspace.getBoundingClientRect().width ||
        !workspace.inert || getComputedStyle(rail).visibility !== "hidden" ||
        getComputedStyle(left).visibility !== "hidden" || boardRoot.activeElement?.id !== "board-collapse")
      throw new Error("full board did not cover and deactivate the native workspace");
    content.setAttribute("data-thread-find-target", "conversation");
    let allowWideNavigation;
    const wideNavigation = new Promise(resolve => { allowWideNavigation = resolve; });
    const wideOpening = openWideConversation(() => wideNavigation);
    if (covered.querySelector(scrim))
      throw new Error("an overlay opened before the workspace watch was installed");
    allowWorkspaceWatch();
    await settle();
    covered.querySelector(loading).getAnimations()[0].finish();
    allowWideNavigation();
    if (!await wideOpening) throw new Error("the wide board did not open its native conversation");
    boardRoot.getElementById("board-collapse").click();
    expand.click();
    if (await openWideConversation(() => { throw new Error("a duplicate opened"); }))
      throw new Error("the window opened two conversation overlays");
    if (document.querySelector(page) !== covered || covered.querySelectorAll(scrim).length !== 1)
      throw new Error("a collapse or re-open detached the active conversation overlay");
    const modeBuild = Object.assign(document.createElement("script"), {
      type: "module",
      src: "/assets/348410.72fffc68ce.js",
    });
    document.head.append(modeBuild);
    const modeSurface = document.createElement("div");
    modeSurface.setAttribute("data-sidebar-navigation-root", "true");
    modeSurface.innerHTML =
      '<nav><section><button id="fixture-mode" aria-haspopup="menu" aria-expanded="true" aria-controls="fixture-mode-menu" aria-label="切换模式：Codex"><b>Codex</b></button></section>' +
      '<button id="fixture-section" data-size="lg" data-optically-align="start" aria-haspopup="menu" aria-expanded="false" aria-label="Sidebar settings">Settings</button></nav>';
    const modeMenu = document.createElement("div");
    modeMenu.id = "fixture-mode-menu";
    modeMenu.setAttribute("role", "menu");
    modeMenu.setAttribute("aria-labelledby", "fixture-mode");
    modeMenu.innerHTML = '<button role="menuitem">Codex<svg></svg></button><button role="menuitem">ChatGPT Work</button>';
    document.body.append(modeSurface, modeMenu);
    const modeControl = modeSurface.querySelector("#fixture-mode");
    const pointer = () => new PointerEvent("pointerdown", {bubbles: true, cancelable: true});
    const key = (value) => new KeyboardEvent("keydown", {key: value, bubbles: true, cancelable: true});
    if (modeControl.dispatchEvent(pointer()) || modeControl.dispatchEvent(key("Enter")) ||
        modeMenu.firstElementChild.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true})))
      throw new Error("the native mode menu can take over while a conversation is open");
    if (!modeControl.dispatchEvent(key("Tab")) ||
        !modeSurface.querySelector("#fixture-section").dispatchEvent(pointer()))
      throw new Error("mode protection blocks unrelated native input");
    const alternateMode = modeControl.cloneNode(true);
    alternateMode.id = "other-trigger";
    alternateMode.ariaExpanded = "false";
    alternateMode.removeAttribute("aria-controls");
    modeControl.after(alternateMode);
    if (!modeControl.dispatchEvent(pointer()))
      throw new Error("an ambiguous native menu was treated as the mode control");
    alternateMode.remove();
    for (const disabled of ["disabled", "hidden"]) {
      modeControl.setAttribute(disabled, "");
      if (!modeControl.dispatchEvent(pointer())) throw new Error("inactive mode button captured an event");
      modeControl.removeAttribute(disabled);
      if (modeControl.dispatchEvent(pointer())) throw new Error("restored mode button was not protected");
    }
    modeControl.remove();
    if (!modeSurface.querySelector("#fixture-section").dispatchEvent(pointer()))
      throw new Error("sidebar settings replaced an unmounted control");
    modeSurface.querySelector("section").append(modeControl);
    modeBuild.src = "/assets/348410.e9ea667b94.js";
    if (modeControl.dispatchEvent(pointer()))
      throw new Error("the second native renderer did not lock its mode control");
    modeBuild.src = "/assets/348410.beb5f48e0d.js";
    if (modeControl.dispatchEvent(pointer()) || modeControl.dispatchEvent(key("Enter")))
      throw new Error("the 26.1204 renderer did not lock its mode control");
    modeBuild.src = "/assets/348410.ea3d945f39.js";
    if (modeControl.dispatchEvent(pointer()) || modeControl.dispatchEvent(key("Enter")))
      throw new Error("the 26.1209 Mac renderer did not lock its mode control");
    modeBuild.src = "/assets/unknown.js";
    if (!modeControl.dispatchEvent(pointer()))
      throw new Error("the unknown native renderer was treated as verified");
    modeBuild.src = "/assets/348410.72fffc68ce.js";
    const surface = conversation.getBoundingClientRect();
    const leftOfNativePane = surface.left + 24;
    const hit = document.elementFromPoint(leftOfNativePane, surface.top + surface.height / 2);
    if (!fixedMargins(surface, covered.getBoundingClientRect()) || !near(surface.left, nativePane.getBoundingClientRect().left) ||
        !conversation.contains(hit) || !isClickable(threadInput))
      throw new Error("the wide conversation is clipped at the native sidebar boundary");
    covered.querySelector(scrim).click();
    if (!modeControl.dispatchEvent(pointer()) || !modeControl.dispatchEvent(key("Enter")))
      throw new Error("the native mode menu is still locked after closing the conversation");
    rightHeader.append(headerGroup);
    const origin = document.createElement("button");
    const list = document.createElement("div");
    list.style.cssText = "height:100px;overflow:auto";
    origin.style.cssText = "display:block;margin:185px 0 100px;height:25px";
    origin.textContent = "Open session";
    list.append(origin);
    boardRoot.append(list);
    list.scrollTop = 135;
    if (list.scrollTop !== 135) throw new Error("the card list is not scrolled");
    const styles = document.querySelectorAll("style").length;
    const escapeFrom = (target, options = {}) => target.dispatchEvent(
      new KeyboardEvent("keydown", {key: "Escape", bubbles: true, composed: true, cancelable: true, ...options}));
    dock.style.flexShrink = "0";
    sidePanel.before(dock);
    summary.setAttribute("aria-pressed", "true");
    if (!await openWideConversation({openCard: async () => archiveTarget}, origin))
      throw new Error("the card with a pinned summary did not open");
    const pinned = conversation.getBoundingClientRect();
    content.style.width = (workspace.clientWidth - left.offsetWidth - dock.offsetWidth) + "px";
    await settle();
    if (!fixedMargins(pinned, covered.getBoundingClientRect()) || !isClickable(summary) ||
        !near(content.getBoundingClientRect().left, pinned.left) ||
        !near(content.getBoundingClientRect().right, dock.getBoundingClientRect().left) ||
        !isClickable(threadInput))
      throw new Error("opening a card with a pinned summary clipped the main conversation");
    dock.remove();
    summary.setAttribute("aria-pressed", "false");
    toggleSideChat.click();
    await settle();
    checkNativeSplit("opening a detail pane without the legacy layout marker");
    if (!fixedMargins(conversation.getBoundingClientRect(), covered.getBoundingClientRect()))
      throw new Error("opening a detail pane moved the frame");
    popupWrapper.hidden = false;
    summaryPopup.dataset.state = "open";
    positionSummary();
    if (!isClickable(summaryPopup.firstElementChild))
      throw new Error("the native summary is unavailable beside the detail pane");
    document.querySelector("[data-codex-enhancer-conversation-close]").click();
    function checkCoveredSummary() {
      if (covered.querySelector(scrim) || !workspace.inert || summaryPopup.getClientRects().length ||
          popupWrapper.hidden || summaryPopup.dataset.state !== "open")
        throw new Error("returning to the board must cover the native summary without closing it");
    }
    checkCoveredSummary();
    popupWrapper.remove();
    await settle();
    document.body.append(popupWrapper);
    checkCoveredSummary();
    const unrelated = popupWrapper.cloneNode(false);
    unrelated.innerHTML = '<div data-slot="popover-content">Other menu</div>';
    document.body.append(unrelated);
    if (!unrelated.firstElementChild.checkVisibility({visibilityProperty:true}))
      throw new Error("covering a summary also hid an unrelated native popup");
    unrelated.remove();
    const reopening = openWideConversation({openCard: async () => archiveTarget}, origin);
    if (!covered.querySelector(loading) || summaryPopup.getClientRects().length)
      throw new Error("the previous summary leaked through the loading shell");
    if (!await reopening)
      throw new Error("could not reopen the conversation with its summary");
    positionSummary();
    if (!isClickable(summaryPopup.firstElementChild))
      throw new Error("reopening the conversation lost the native summary");
    toggleSideChat.click();
    covered.querySelector(scrim).click();
    checkCoveredSummary();
    escapeFrom(origin);
    if (workspace.inert || !summaryPopup.getClientRects().length)
      throw new Error("the covered summary intercepted Escape or stayed hidden after collapse");
    expand.click();
    checkCoveredSummary();
    popupWrapper.hidden = true;
    summaryPopup.dataset.state = "closed";
    for (const dismissal of ["Escape", "button", "outside", "Escape", "button", "outside"]) {
      origin.focus({preventScroll:true});
      const opening = openWideConversation({openCard: async () => archiveTarget}, origin);
      if (await openWideConversation(() => { throw new Error("navigation started twice"); }))
        throw new Error("a pending card did not own its overlay");
      if (!await opening || routeListeners.size !== 2)
        throw new Error("expected one board subscription and one conversation subscription");
      const backdrop = covered.querySelector(scrim);
      const toggle = document.querySelector("[data-codex-enhancer-conversation-toggle]");
      const close = document.querySelector("[data-codex-enhancer-conversation-close]");
      const checkLayer = (focused) => {
        if (focused !== expand.parentElement.contains(toggle) || close.hidden !== focused)
          throw new Error("restore did not follow the Enhancer sidebar");
        boardRoot.getElementById("board-collapse").click();
        if (modeControl.dispatchEvent(pointer()) || modeControl.dispatchEvent(key("Enter")) ||
            covered.inert !== focused || !covered.isConnected || !backdrop.isConnected ||
            document.querySelectorAll(scrim).length !== 1 || !covered.firstElementChild.inert)
          throw new Error("mode switch or drawer collapse escaped the active conversation");
      };
      checkLayer(false);
      toggle.click();
      checkLabels([toggle, "Restore window", "还原到浮窗"]);
      if (routeListeners.size !== 2 || threadInput.value !== "unsent" ||
          list.scrollTop !== 135 || toggle.scrollWidth > toggle.clientWidth)
        throw Error("translating the focused session changed the route, draft, scroll position or button size");
      checkLayer(true);
      const history = document.createElement("div");
      history.setAttribute("data-history-message-id", "prior");
      history.innerHTML = '<div data-codex-escape-boundary><div contenteditable="true">Unsent</div></div>';
      const inline = history.querySelector("[contenteditable]");
      content.append(history);
      inline.addEventListener("keydown", event => {
        if (event.key === "Escape") { event.preventDefault(); history.remove(); }
      });
      if (escapeFrom(inline) || history.isConnected) throw new Error("history edit lost Escape");
      checkLayer(true);
      const menu = document.createElement("div");
      menu.setAttribute("role", "menu");
      menu.dataset.state = "open";
      menu.addEventListener("keydown", event => {
        if (event.key === "Escape") { event.preventDefault(); menu.remove(); }
      });
      document.body.append(menu);
      if (escapeFrom(menu) || menu.isConnected || !escapeFrom(threadInput, {isComposing: true}))
        throw new Error("the active menu or IME lost Escape priority");
      checkLayer(true);
      if (escapeFrom(threadInput) || escapeFrom(threadInput, {repeat:true}))
        throw new Error("focus dismissal did not consume Escape and its key repeat");
      checkLayer(false);
      if (dismissal === "Escape") escapeFrom(threadInput);
      else (dismissal === "button" ? close : backdrop).click();
      if (!covered.isConnected || boardRoot.activeElement !== origin || list.scrollTop !== 135 ||
          threadInput.value !== "unsent" || covered.firstElementChild.inert || !workspace.inert)
        throw new Error(dismissal + " lost the board position, focus, or native draft");
      if (routeListeners.size !== 1 || document.querySelectorAll("style").length !== styles ||
          document.querySelector(scrim + ", " + loading + ", [data-codex-enhancer-conversation-actions]") ||
          !modeControl.dispatchEvent(pointer()) || !modeControl.dispatchEvent(key("Enter")))
        throw new Error(dismissal + " retained conversation resources or the mode lock");
    }
    workspace.removeAttribute("data-app-shell-workspace-row");
    await openWideConversation({openCard: async () => ({hostId: "local", threadId: "unverifiable"})}, origin);
    await new Promise(resolve => setTimeout(resolve, 450));
    const safeClose = checkDismissBackdrop(covered);
    if (covered.inert || !isClickable(safeClose) ||
        document.querySelector("[data-codex-enhancer-conversation-actions]"))
      throw new Error("an unverified destination gained a native return action or lost its close control");
    safeClose.click();
    workspace.setAttribute("data-app-shell-workspace-row", "");
    const verifyReturn = async (fault, dismiss, initial = false) => {
      const flash = document.createElement("style");
      flash.textContent = "[data-app-shell-workspace-row][data-codex-enhancer-conversation-frame]{width:540px!important}";
      const undo = initial && fault(flash);
      origin.focus({preventScroll:true});
      if (!await openWideConversation({openCard: async () => archiveTarget}, origin))
        throw new Error("failed to open a conversation for recovery");
      const originalScrim = covered.querySelector(scrim);
      const back = () => document.querySelector("[data-codex-enhancer-conversation-close][data-return-to-board]");
      if (dismiss === "button") {
        document.head.append(flash);
        await settle();
        flash.remove();
        for (const width of [0, 340]) {
          left.style.width = titlebar.style.left = width + "px";
          await settle();
          if (covered.inert || !fixedMargins(conversation.getBoundingClientRect(), covered.getBoundingClientRect()))
            throw new Error("a transient reflow or sidebar toggle changed the floating frame");
        }
        await new Promise(resolve => setTimeout(resolve, 410));
        if (covered.inert) throw new Error("a transient reflow triggered recovery");
      }
      const repair = initial ? undo : fault(flash);
      for (let tries = 0; tries < 45 && !back(); tries++) await settle();
      const button = back();
      if (!button || !isClickable(button) || !covered.inert || covered.style.clipPath ||
          document.querySelector("[data-codex-enhancer-conversation-frame], [data-codex-enhancer-conversation-toggle]") ||
          toggleSideChat.closest("[inert]") || covered.querySelector(scrim) !== originalScrim ||
          routeListeners.size !== 2 || !near(conversation.getBoundingClientRect().left, left.getBoundingClientRect().right) ||
          modeControl.dispatchEvent(pointer()) || threadInput.value !== "unsent")
        throw new Error("layout failure did not expose the same native session with one return path");
      checkLabels([button, "Back to board", "返回看板"]);
      repair();
      await settle();
      if (back() !== button || !covered.inert) throw new Error("the broken frame automatically reopened");
      const popup = document.createElement("div");
      popup.setAttribute("data-composer-overlay-floating-ui", "true");
      document.body.append(popup);
      threadInput.focus();
      if (!escapeFrom(threadInput) || back() !== button) throw new Error("the composer menu lost Escape");
      popup.remove();
      if (dismiss === "button") button.click();
      else escapeFrom(threadInput);
      if (back() || covered.inert || covered.style.visibility || covered.firstElementChild.inert ||
          originalScrim.isConnected || routeListeners.size !== 1 || !workspace.inert ||
          boardRoot.activeElement !== origin || list.scrollTop !== 135 || threadInput.value !== "unsent" ||
          document.querySelectorAll("style").length !== styles)
        throw new Error("returning from layout failure lost state or leaked the overlay");
    };
    await verifyReturn(style => {
      document.head.append(style);
      return () => style.remove();
    }, "button");
    await verifyReturn(() => {
      workspace.removeAttribute("data-app-shell-workspace-row");
      return () => workspace.setAttribute("data-app-shell-workspace-row", "");
    }, "Escape", true);
    await verifyReturn(() => {
      const previous = content.style.width;
      content.style.width = "1935px";
      return () => { content.style.width = previous; };
    }, "Escape");
    await verifyReturn(style => {
      style.textContent = "[data-codex-enhancer-conversation-frame] main{flex:0 0 744px!important;margin-left:auto}";
      document.head.append(style);
      return () => style.remove();
    }, "Escape");
    await verifyReturn(style => {
      style.textContent = "[data-codex-enhancer-conversation-frame] [data-app-shell-titlebar]{display:none!important}";
      document.head.append(style);
      return () => style.remove();
    }, "Escape", true);
    await verifyReturn(style => {
      style.textContent = "[data-codex-enhancer-page]:not([inert]){clip-path:none!important}";
      document.head.append(style);
      return () => style.remove();
    }, "Escape");
    const canSwitch = () => document.documentElement.dispatchEvent(
      new Event("codex-enhancer:can-switch-mode", {cancelable:true}));
    const editorDialog = document.createElement("dialog");
    editorDialog.innerHTML = '<textarea>unsaved</textarea>';
    boardRoot.append(editorDialog);
    editorDialog.showModal();
    boardRoot.getElementById("board-collapse").click();
    expand.click();
    if (canSwitch() || wideHost.canSwitchMode() || modeControl.dispatchEvent(pointer()) ||
        modeControl.dispatchEvent(key("Enter")) || modeMenu.firstElementChild.dispatchEvent(
          new MouseEvent("click", {bubbles:true,cancelable:true})) ||
        await openWideConversation(() => { throw new Error("left the editor"); }) ||
        !editorDialog.open || !editorDialog.isConnected || editorDialog.firstChild.value !== "unsaved")
      throw new Error("a command, click or parent action bypassed the open board editor");
    editorDialog.ariaBusy = "true";
    if (escapeFrom(editorDialog.firstChild) || canSwitch() || !editorDialog.open || !covered.isConnected)
      throw new Error("a save lost the board to Escape or mode selection");
    editorDialog.close();
    editorDialog.remove();
    if (!canSwitch() || !wideHost.canSwitchMode() || !modeControl.dispatchEvent(pointer()))
      throw new Error("closing the editor did not release mode selection");
    list.remove();
    headerGroup.remove();
    boardRoot.getElementById("board-collapse").focus();
    modeSurface.remove();
    modeMenu.remove();
    modeBuild.remove();
    if (getComputedStyle(nativePane).clipPath === "none")
      throw new Error("closing the floating conversation removed the native pane's clipping");
    content.removeAttribute("data-thread-find-target");
    const nativeHidden = document.createElement("style");
    nativeHidden.textContent = "[hidden]:where(:not([hidden=until-found])){display:none!important}";
    document.head.append(nativeHidden);
    boardRoot.activeElement.click();
    if (document.querySelector(page) || routeListeners.size || workspace.inert || document.activeElement !== expand ||
        !threadInput.isConnected || threadInput.value !== "unsent")
      throw new Error("collapse did not preserve native input and return focus");
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const exit = covered.getAnimations()[0];
      if (!exit) throw new Error("missing drawer return slide");
      exit.pause();
      exit.currentTime = exit.effect.getTiming().duration / 2;
      const edge = covered.getBoundingClientRect().right;
      const bounds = workspace.getBoundingClientRect();
      if (!covered.inert || edge <= bounds.left || edge >= bounds.right)
        throw new Error("drawer did not slide back across the workspace");
      exit.finish();
      await settle();
      if (covered.checkVisibility()) throw new Error("collapsed drawer remained visible");
    }
    const releaseEscape = () => document.activeElement.dispatchEvent(new KeyboardEvent("keyup", {
      key: "Escape", bubbles: true, composed: true, cancelable: true,
    }));
    const shortcut = (target, key, options = {}) => target.dispatchEvent(new KeyboardEvent("keydown", {
      key, bubbles: true, composed: true, cancelable: true, ctrlKey: true, ...options,
    }));
    releaseEscape();
    const tip = document.createElement("div");
    tip.popover = "manual";
    tip.role = "tooltip";
    expand.parentElement.shadowRoot.append(tip);
    threadInput.focus();
    tip.showPopover();
    await settle();
    if (!shortcut(threadInput, "k") || !shortcut(threadInput, "b") || document.activeElement !== threadInput)
      throw new Error("read-only sidebar info blocked native input or navigation");
    tip.hidePopover();
    tip.remove();
    expand.focus();
    const picker = document.createElement("div");
    picker.popover = "auto";
    picker.tabIndex = 0;
    expand.parentElement.shadowRoot.append(picker);
    picker.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      picker.hidePopover();
      expand.focus();
    });
    picker.showPopover();
    picker.focus();
    await settle();
    if (shortcut(picker, "k") || escapeFrom(picker) || picker.matches(":popover-open"))
      throw new Error("the sidebar picker lost keyboard ownership");
    await settle();
    if (escapeFrom(expand, {repeat:true}) || releaseEscape() || unguarded ||
        document.documentElement.hasAttribute("data-codex-escape-boundary"))
      throw new Error("the held sidebar dismissal leaked into native stop confirmation");
    picker.remove();
    let leaked = 0;
    const observe = event => { if (event.key === "Escape" || event.key === "k") leaked++; };
    window.addEventListener("keydown", observe);
    window.addEventListener("keyup", observe);
    for (let i = 0; i < 4; i++) {
      expand.click();
      await settle();
      const current = document.querySelector(page);
      const root = current.firstElementChild.shadowRoot;
      const field = document.createElement("textarea");
      root.append(field);
      field.focus();
      if (shortcut(field, "k") || shortcut(field, "k", {ctrlKey:false, metaKey:true}) ||
          !["c", "v", "a", "z", "x"].every(key => shortcut(field, key)))
        throw new Error("the board did not isolate search while preserving editing");
      if (!escapeFrom(field, {isComposing:true}) || !escapeFrom(field, {keyCode:229}) ||
          !current.isConnected || !field.matches(":focus"))
        throw new Error("the drawer consumed composition input");
      leaked = 0;
      if (escapeFrom(field) || current !== covered || !current.isConnected || document.querySelector(page) ||
          !current.inert || routeListeners.size || document.activeElement !== expand ||
          escapeFrom(expand, {repeat:true}) || leaked || unguarded)
        throw new Error("closing the drawer also armed the native stop handler");
      if (releaseEscape() || leaked) throw new Error("Escape keyup reached the underlying window");
      if (document.documentElement.hasAttribute("data-codex-escape-boundary") ||
          !escapeFrom(expand) || !shortcut(expand, "k") || leaked !== 2 || unguarded !== 1)
        throw new Error("native Escape or search was not restored after key release");
      unguarded = 0;
      const motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      const returning = current.getAnimations()[0];
      if (motion && !returning) throw new Error("Escape skipped the drawer slide");
      if (returning) {
        returning.pause();
        returning.currentTime = returning.effect.getTiming().duration / 2;
      }
      const interruptedEdge = current.getBoundingClientRect().right;
      expand.click();
      if (motion && Math.abs(current.getBoundingClientRect().right - interruptedEdge) > 1)
        throw new Error("reversing the drawer jumped to the edge");
      await settle();
      if (document.querySelector(page) !== current || root.activeElement !== field ||
          routeListeners.size !== 1 || !workspace.inert)
        throw new Error("reopening lost focus, replaced the board or duplicated the route");
      field.remove();
      root.getElementById("board-collapse").click();
    }
    window.removeEventListener("keydown", observe);
    window.removeEventListener("keyup", observe);
    window.removeEventListener("keydown", beforeHost, true);
    expand.click();
    const archiveBoard = document.querySelector(page);
    content.setAttribute("data-thread-find-target", "conversation");
    await settle();
    if (!await openWideConversation({openCard: async () => archiveTarget}, origin))
      throw Error("archive target failed to open");
    const release = protectWideArchive(archiveTarget);
    publishRoute({historyAction: "REPLACE", location: {pathname: "/", search: ""}});
    await settle();
    release();
    if (document.querySelector(page) !== archiveBoard || archiveBoard.querySelector(scrim) || !workspace.inert ||
        getComputedStyle(rail).visibility !== "hidden")
      throw new Error("Codex returning home during archive closed the full board");
    const cloudThread = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const { mainConversationValue, stopMainWatch, watchMainConversation } =
      requireFrom("./host.js")("../extensions/desktop/main-conversation.js");
    const taskContainer = expand.parentElement;
    const retainedDraft = "local-chatgpt:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const projectId = "g-p-" + "a".repeat(32);
    const projectPath = "/g/" + projectId + "/c/" + cloudThread;
    const named = projectPath.replace(projectId, projectId + "-example");
    const cloudPage = { location: { pathname: named, search: "" } };
    conversation.setAttribute("data-app-shell-active-page", "true");
    content.setAttribute("data-thread-find-target", "conversation");
    content.setAttribute("data-app-shell-focus-area", "main");
    cloudMarker.setAttribute("data-above-composer-conversation-id", "chatgpt:" + retainedDraft);
    content.append(cloudMarker);
    let assigned;
    watchMainConversation(taskContainer, {state: cloudPage}, () => null,
      key => key === retainedDraft ? assigned : undefined, () => "fixture", () => () => {});
    const retainedOpening = openWideConversation({
      async openCard() {
        await navigateBesideBoard(archiveBoard.getAttribute(workspaceWatch), projectPath, () =>
          publishRoute({historyAction:"PUSH", location:{pathname:projectPath, search:""}}));
        publishRoute({historyAction:"REPLACE", ...cloudPage});
        return {cloud:true, accountId:"account", userId:"user", threadId:cloudThread, projectId};
      },
    });
    await settle();
    if (!archiveBoard.querySelector(loading) || taskContainer.hasAttribute(mainConversationValue))
      throw new Error("a retained composer with no verified assignment was treated as ready");
    assigned = cloudThread;
    cloudMarker.classList.add("assigned");
    if (!await retainedOpening || JSON.parse(taskContainer.getAttribute(mainConversationValue))?.threadId !== cloudThread)
      throw new Error("the assigned Work composer did not open on the named project route");
    archiveBoard.querySelector(scrim).click();
    taskContainer.dispatchEvent(new Event(stopMainWatch));
    if (taskContainer.hasAttribute(mainConversationValue))
      throw new Error("the retired main page kept its draft mapping");
    cloudMarker.remove();
    conversation.removeAttribute("data-app-shell-active-page");
    content.removeAttribute("data-thread-find-target");
    content.removeAttribute("data-app-shell-focus-area");
    for (const path of ["/c/" + cloudThread, "/g/g-p-cloud/c/" + cloudThread]) {
      await navigateBesideBoard(archiveBoard.getAttribute(workspaceWatch), path, () =>
        publishRoute({historyAction: "PUSH", location: {pathname: path, search: ""}}));
      const releaseCloud = protectWideArchive({cloud: true, threadId: cloudThread});
      publishRoute({historyAction: "REPLACE", location: {pathname: "/", search: ""}});
      await settle();
      releaseCloud();
      if (document.querySelector(page) !== archiveBoard || !workspace.inert)
        throw new Error("the cloud archive fallback closed the full board");
    }
    content.append(draftEditor);
    rightHeader.append(headerGroup);
    const outgoingPage = conversation.cloneNode(false);
    outgoingPage.hidden = true;
    conversation.before(outgoingPage);
    const openingDraft = openWideConversation(() => Promise.resolve(), undefined, {draft: "new"});
    archiveBoard.querySelector(loading).getAnimations()[0].finish();
    if (!await openingDraft) throw new Error("the wide board did not open its new-session popup");
    outgoingPage.remove();
    const draftPopup = archiveBoard.querySelector(scrim);
    const draftFocus = document.querySelector("[data-codex-enhancer-conversation-toggle]");
    if (!draftFocus) throw new Error("the native draft did not receive its floating controls");
    const newThread = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const draftId = "client-new-thread:" + newThread;
    const pending = {pendingChatStart: true, submittedThreadId: draftId};
    for (const thread of [draftId, newThread]) {
      publishRoute({historyAction: "REPLACE", location: {pathname: "/local/" + thread, search: "", state: pending}});
      await settle();
      if (!draftPopup.isConnected || !archiveBoard.style.clipPath)
        throw new Error("submitting the first message closed the wide board or its popup");
    }
    const retiredGuard = document.createElement("button");
    retiredGuard.setAttribute("data-codex-enhancer-todo-submit", "");
    retiredGuard.ariaBusy = "true";
    content.append(retiredGuard);
    draftFocus.click();
    retiredGuard.remove();
    if (!archiveBoard.inert || wideHost.canSwitchMode() || !draftPopup.isConnected)
      throw new Error("the promoted draft could not enter focus mode");
    draftFocus.click();
    if (archiveBoard.inert || !archiveBoard.style.clipPath || !draftPopup.isConnected)
      throw new Error("the promoted draft lost its original overlay when leaving focus mode");
    titlebar.removeAttribute("data-app-shell-titlebar");
    await new Promise(resolve => setTimeout(resolve, 210));
    publishRoute({historyAction: "PUSH", location: {pathname: "/automations", search: ""}});
    await new Promise(resolve => setTimeout(resolve, 250));
    if (document.querySelector(page + ", [data-codex-enhancer-conversation-actions]") ||
        workspace.inert || document.activeElement === expand)
      throw new Error("external navigation should take over without returning launcher focus");
    wideHost.stop();

    const { mountSectionToggle } = requireFrom("./host.js")("../sidebar/examples/section-toggle.js");
    const receiver = document.createElement("aside");
    receiver.innerHTML = '<nav><div data-app-action-sidebar-scroll><div><div data-sidebar-primary-navigation="true"><section data-app-action-sidebar-section><button data-app-action-sidebar-thread-row data-sidebar-destination="future">Future</button></section></div><section data-app-action-sidebar-section data-app-action-sidebar-section-heading="Recents">Native sessions</section></div><div hidden></div></div></nav>';
    left.replaceWith(receiver);
    document.head.insertAdjacentHTML("beforeend", '<script type="module" src="/assets/348410.72fffc68ce.js"><' + '/script>');
    const taskSelector = "[data-codex-enhancer-tasks]";
    const styleSelector = "[data-codex-enhancer-task-style]";
    const diagnostics = [];
    let releases = 0;
    const taskHost = runtime.startUiHost({
      modeSelection: {},
      async fetchState() { return {items: [], autoOpen: false}; },
      subscribe() {},
      proof(stage, detail) { if (stage === "task-sidebar-surface") diagnostics.push(detail); },
      mountTasks(surface) {
        const stop = mountSectionToggle(surface);
        return () => { ++releases; stop(); stop(); };
      },
    });
    const taskNode = document.querySelector(taskSelector);
    const scroll = taskNode.parentElement;
    const primary = scroll.querySelector("[data-sidebar-primary-navigation]");
    const tail = scroll.lastElementChild;
    if (taskNode.previousElementSibling !== primary.parentElement || !tail.hidden ||
        primary.getBoundingClientRect().bottom > taskNode.getBoundingClientRect().top)
      throw Error("tasks must follow native navigation and precede the hidden tail");
    await (${verifyModeObserver})(receiver, taskNode, ${verifyModeCaption});
    const toggle = taskNode.querySelector("button");
    const nativeSection = receiver.querySelector("[data-app-action-sidebar-section-heading]");
    toggle.click();
    if (getComputedStyle(nativeSection).display !== "none" || toggle.getAttribute("aria-pressed") !== "true")
      throw new Error("the contract example did not hide native sections");
    for (const name of ["Projects", "项目", "最近", "进行中", "待处理", "待归档", "Recents"]) {
      nativeSection.setAttribute("data-app-action-sidebar-section-heading", name);
      if (getComputedStyle(nativeSection).display !== "none") throw Error("a native session section remained visible");
    }
    nativeSection.setAttribute("data-app-action-sidebar-section-heading", "A new feature");
    if (getComputedStyle(nativeSection).display === "none") throw Error("an unknown native feature was hidden");
    nativeSection.setAttribute("data-app-action-sidebar-section-heading", "Recents");
    toggle.focus();
    if (!primary.querySelector("button").checkVisibility())
      throw Error("navigation containing a thread shortcut was hidden");
    tail.hidden = false;
    await settle();
    if (tail.nextElementSibling !== taskNode) throw Error("revealed feature followed tasks");
    tail.hidden = true;
    await settle();
    if (taskNode.nextElementSibling !== tail) throw Error("hidden tail was displaced");
    const late = document.createElement("section");
    late.innerHTML = '<div><button>Another feature</button></div>';
    tail.before(late);
    await settle();
    if (late.nextElementSibling !== taskNode || taskNode.nextElementSibling !== tail ||
        late.getBoundingClientRect().bottom > taskNode.getBoundingClientRect().top ||
        document.activeElement !== toggle || releases !== 0)
      throw Error("late navigation displaced tasks or lost focus");
    const sidebarEscape = new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true});
    toggle.dispatchEvent(sidebarEscape);
    if (!sidebarEscape.defaultPrevented || getComputedStyle(nativeSection).display === "none" || toggle.getAttribute("aria-pressed") !== "false")
      throw new Error("the independent example did not restore sections on focused Escape");
    const duplicate = receiver.cloneNode(true);
    duplicate.querySelector(taskSelector)?.remove();
    receiver.after(duplicate);
    await settle();
    if (taskNode.isConnected || diagnostics.at(-1)?.state !== "ambiguous")
      throw new Error("an ambiguous confirmed binding attached to a sidebar");
    receiver.remove();
    await settle();
    if (document.querySelector(taskSelector) !== taskNode || document.querySelectorAll(styleSelector).length !== 1 || releases !== 0)
      throw new Error("the contract duplicated or released the remounted task view");
    if (taskNode.previousElementSibling?.textContent !== "Another feature" || !taskNode.nextElementSibling?.hidden)
      throw Error("task order changed on remount");
    taskHost.stop();
    taskHost.stop();
    toggle.click();
    if (releases !== 1 || document.querySelector(taskSelector) || document.querySelector(styleSelector) ||
        taskNode.hasAttribute("data-codex-enhancer-task-view") || toggle.getAttribute("aria-pressed") !== "false")
      throw new Error("stopping a task view retained resources or its listener");
    let attempts = 0;
    const failedTaskHost = runtime.startUiHost({
      async fetchState() { return {items: [], autoOpen: false}; },
      subscribe() {},
      proof(stage, detail) { if (stage === "task-sidebar-surface") diagnostics.push(detail); },
      mountTasks() { ++attempts; throw new Error("fixture task initialization failure"); },
    });
    await settle();
    window.dispatchEvent(new Event("resize"));
    await settle();
    if (attempts !== 1 || diagnostics.at(-1)?.state !== "mount-failed" ||
        document.querySelector(taskSelector) || document.querySelector(styleSelector))
      throw new Error("an unsuccessful task mount retried or retained resources");
    failedTaskHost.stop();
    result.textContent = "passed";
  } catch (error) {
    result.textContent = error.message;
  }
</script>`;

const modules = [
    "../object.js",
    "../i18n/core.js",
    "../i18n/common.js",
    "../i18n/shell.js",
    "../i18n/wire/desktopAdapter.js",
    "../extensions/sidebar-item.js",
    "./host.js",
    "../extensions/desktop/product-mode.js",
    "../extensions/desktop/fedora-modules.js",
    "../extensions/desktop/fedora-profiles.js",
    "../extensions/desktop/fedora-renderers.js",
    "../extensions/desktop/renderer.js",
    "../extensions/desktop/mode-commands.js",
    "./registry.js",
    "./requests.js",
    "./conversation-actions.js",
    "./conversation-frame.js",
    "../extensions/placement.js",
    "../sidebar/examples/section-toggle.js",
    "../extensions/desktop/identity.js",
    "../extensions/encoding.js",
    "../extensions/desktop/conversation-route.js",
    "../extensions/desktop/main-conversation.js",
    "./navigation-access.js",
    "../navigation/interaction.js",
    "./interactions.js",
    "../sidebar/contract.js",
    "../sidebar/scrollbar.js",
    "../extensions/desktop/native-copy.js",
    "../extensions/desktop/mode-control.js",
    "./mode-menu.js",
    "./sidebar-tasks.js",
];
const sources = Object.fromEntries(
    await Promise.all(
        modules.map(async (name) => [name, await readFile(join(runtime, name), "utf8")]),
    ),
);
const server = createServer((request, response) => {
    if (request.url === "/") response.setHeader("Content-Type", "text/html").end(fixture);
    else if (request.url === "/modules.json")
        response.setHeader("Content-Type", "application/json").end(JSON.stringify(sources));
    else response.writeHead(404).end();
});
async function exerciseWindow(url, profile) {
    const page = await pollOfficial(5000, async () => {
        const port = readPort(profile);
        if (!port) return;
        return (await targets(port)).find((target) => target.type === "page" && target.url === url);
    });
    assert.ok(page, "the fixture window did not open");
    const socket = await connect(page.webSocketDebuggerUrl);
    try {
        let wheelSent = false;
        const result = await pollOfficial(12000, async () => {
            const { message, point } = await evaluate(
                socket,
                "({message:document.getElementById('result')?.textContent,point:window.wheelPoint})",
            );
            if (message && message !== "waiting") return message;
            if (point && !wheelSent) {
                const reply = await socket.call("Input.dispatchMouseEvent", {
                    type: "mouseWheel",
                    ...point,
                    deltaX: 0,
                    deltaY: 80,
                });
                assert.equal(reply.error, undefined);
                wheelSent = true;
            }
        });
        assert.equal(result, "passed");
        assert.ok(wheelSent, "the fixture did not exercise the mouse wheel");
        console.log(JSON.stringify({ runtime, browser, result }));
    } finally {
        socket.close();
    }
}

const profile = await mkdtemp(join(tmpdir(), "enhancer-mount-"));
try {
    await new Promise((ready, fail) => server.once("error", fail).listen(0, "127.0.0.1", ready));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const chrome = spawn(
        browser,
        [
            "--headless",
            "--disable-gpu",
            "--remote-debugging-port=0",
            "--no-proxy-server",
            "--window-size=2800,850",
            `--user-data-dir=${profile}`,
            url,
        ],
        { timeout: 20_000, stdio: "ignore" },
    );
    await once(chrome, "spawn");
    const closed = once(chrome, "close");
    try {
        await exerciseWindow(url, profile);
    } finally {
        chrome.kill();
        await closed;
    }
} finally {
    await new Promise((done) => server.close(done));
    await rm(profile, { force: true, recursive: true, maxRetries: 3 });
}
