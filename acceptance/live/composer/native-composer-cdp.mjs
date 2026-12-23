import assert from "node:assert/strict";
import { readlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

assert.ok(
    Object.values(networkInterfaces())
        .flat()
        .every((x) => x.internal),
);
const cdp = new URL(`http://127.0.0.1:${process.env.APP_CDP_PORT}`);
const mark = (phase, value) => console.log(JSON.stringify({ phase, value }));
async function until(check, label, timeout = 18000) {
    const end = Date.now() + timeout;
    let error;
    while (Date.now() < end) {
        try {
            const value = await check();
            if (value) return value;
        } catch (failure) {
            error = failure;
        }
        await sleep(250);
    }
    throw new Error(`Timed out: ${label}`, { cause: error });
}
async function targets() {
    return (await (await fetch(new URL("/json/list", cdp))).json()).filter(
        (x) => x.url.startsWith("app://-") && x.type === "page",
    );
}
function connect(target) {
    const endpoint = new URL(target.webSocketDebuggerUrl);
    assert.equal(endpoint.protocol, "ws:");
    assert.equal(endpoint.host, cdp.host);
    const ws = new WebSocket(endpoint);
    const ready = new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = reject;
    });
    let key = 0;
    let pinnedWorld;
    const inflight = new Map();
    const eventListeners = new Set();
    ws.onmessage = ({ data }) => {
        const msg = JSON.parse(data);
        if (msg.method) {
            for (const listener of eventListeners) listener(msg.method, msg.params);
        }
        const pending = inflight.get(msg.id);
        if (!pending) return;
        inflight.delete(msg.id);
        if (msg.error) pending.reject(Error(msg.error.message));
        else pending.resolve(msg.result);
    };
    async function send(method, params = {}) {
        await ready;
        if (pinnedWorld && method === "Runtime.evaluate") {
            assert(params.contextId === undefined && params.uniqueContextId === undefined);
            params = { ...params, uniqueContextId: pinnedWorld };
        }
        return new Promise((resolve, reject) => {
            const id = ++key;
            inflight.set(id, { resolve, reject });
            ws.send(JSON.stringify({ id, method, params }));
        });
    }
    async function evaluate(expression) {
        const { result, exceptionDetails } = await send("Runtime.evaluate", {
            expression,
            returnByValue: true,
            awaitPromise: true,
        });
        if (exceptionDetails)
            throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
    }
    const call = (fn, value) => evaluate(`(${fn})(${JSON.stringify(value)})`);
    const button = (label) =>
        call(
            (label) =>
                [
                    ...document.querySelectorAll(
                        "button,[role=menuitem],[role=option],[role=menuitemradio]",
                    ),
                ]
                    .find(
                        (x) =>
                            x.checkVisibility() &&
                            (x.innerText?.trim().split("\n")[0] === label ||
                                x.getAttribute("aria-label") === label),
                    )
                    ?.click(),
            label,
        );
    return {
        send,
        evaluate,
        call,
        button,
        pinWorld(uniqueId) {
            assert(typeof uniqueId === "string" && uniqueId && !pinnedWorld);
            pinnedWorld = uniqueId;
        },
        onEvent(listener) {
            eventListeners.add(listener);
            return () => eventListeners.delete(listener);
        },
        close: () => ws.close(),
    };
}
const modelSeen = [];
const heldModelPrompts = new Set();
const scripts = new Map();
const failedModelPrompts = new Set();

export function failModelResponse(prompt) {
    failedModelPrompts.add(prompt);
}

export function scriptModelResponse(prompt, steps) {
    scripts.set(prompt, [...steps]);
}

export function holdModelResponse(prompt) {
    heldModelPrompts.add(prompt);
}
const model = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url?.split("?")[0] !== "/v1/responses") {
        mark("loopback-http", { method: req.method, path: req.url });
        res.writeHead(404).end();
        return;
    }
    const pieces = [];
    for await (const p of req) pieces.push(p);
    const body = JSON.parse(Buffer.concat(pieces));
    modelSeen.push(body);
    const input = JSON.stringify(body.input);
    if ([...failedModelPrompts].some((prompt) => input.includes(prompt))) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Isolated lifecycle provider failure" } }));
        return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const prompt of heldModelPrompts) {
        if (!input.includes(prompt)) continue;
        const created = { type: "response.created", response: { id: "resp_held_fixture" } };
        res.write(`event: ${created.type}\ndata: ${JSON.stringify(created)}\n\n`);
        return;
    }
    const steps = [...scripts].find(([prompt]) => input.includes(prompt))?.[1];
    const step = steps?.shift();
    const id = step ? `resp_isolated_${modelSeen.length}` : "resp_isolated_composer";
    const reply = {
        id: "fixture-reply",
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "isolated echo" }],
    };
    for (const record of [
        { type: "response.created", response: { id } },
        {
            type: "response.output_item.done",
            item: step ? await step(body) : reply,
        },
        {
            type: "response.completed",
            response: {
                id,
                usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
            },
        },
    ])
        res.write(`event: ${record.type}\ndata: ${JSON.stringify(record)}\n\n`);
    res.end();
});
await new Promise((resolve, reject) => {
    model.once("error", reject);
    model.listen(19741, "127.0.0.1", resolve);
});
async function seedIdentity(
    client,
    worktreePicker = false,
    locale = "en-US",
    { localTurn = false } = {},
) {
    const { button, evaluate, call } = client;
    await until(
        async () => {
            if (locale === "zh-CN") await button("跳过");
            await button("Skip");
            return evaluate('!!document.querySelector("[data-app-shell-workspace]")');
        },
        "native shell",
        30000,
    );
    const offlineNavigation =
        process.env.UI3_LIVE === "0" || process.env.MODE_SHORTCUT_LIVE === "1";
    const seed = async ({ worktreePicker, offlineNavigation, localTurn }) => {
        function scopeFromHooks(fiber) {
            for (let hook = fiber.memoizedState; hook; hook = hook.next) {
                const { memoizedState: state } = hook;
                const scope = Array.isArray(state) ? state[0] : state?.current;
                if (scope?.scope?.__scopeBrand === "AppScope") return scope;
            }
        }
        function findScope() {
            const shell = document.querySelector("[data-app-shell-workspace]");
            const key = Object.keys(shell).find((key) => key.startsWith("__reactFiber$"));
            for (let fiber = shell[key]; fiber; fiber = fiber.return) {
                const scope = scopeFromHooks(fiber);
                if (scope) return scope;
            }
            throw new Error("Missing native app scope");
        }
        async function findRegistry() {
            const scripts = document.querySelectorAll(
                'script[type=module][src*="/assets/348410."]',
            );
            if (scripts.length !== 1 || new URL(scripts[0].src).origin !== location.origin)
                throw Error("Missing or ambiguous native module registry");
            const current = scripts[0].src === "app://-/assets/348410.31468bbfc6.js";
            const loader = (await import(scripts[0].src)).__webpack_require__;
            function cached(id) {
                if (!Object.hasOwn(loader.c, id) || loader.c[id].id !== id)
                    throw Error(`Missing fixture module ${id}`);
                return loader.c[id].exports;
            }
            return { current, loader, cached };
        }
        function authState(module, id) {
            const identity = module.PO ?? (id === (current ? "tIwb" : "SPnB") && module.P);
            if (!identity) throw new Error("Missing isolated native auth atom");
            const native = scope.get(identity);
            if (!native || !("authenticatedAccountId" in native) || !("userId" in native))
                throw new Error("Missing isolated native auth state");
            return { native, identity };
        }
        const scope = findScope();
        const { current, loader, cached } = await findRegistry();
        function enableWorktreePicker() {
            const gate = "505458";
            const flags = cached(current ? "zEAl" : "OMIV");
            const client = scope.get(flags.M9 ?? flags.M);
            const getFeatureGate = client.getFeatureGate.bind(client);
            client.getFeatureGate = (name, ...args) => {
                const result = getFeatureGate(name, ...args);
                return name === gate
                    ? {
                          ...result,
                          value: true,
                          details: { ...result.details, reason: "LocalOverride" },
                      }
                    : result;
            };
            scope.set(flags.JW ?? flags.J, gate, true);
        }
        if (worktreePicker) enableWorktreePicker();
        const candidates = Object.keys(loader.m).filter(
            (id) =>
                loader.m[id].toString().includes("chatGptAuthenticatedAccountId$:()=>") &&
                loader.m[id].toString().includes("chatGptAuthenticatedUserId$:()=>"),
        );
        if (candidates.length !== 1)
            throw Error(`ambiguous fixture auth atom: ${candidates.length}`);
        const a = cached(candidates[0]);
        const accountId = "00000000-0000-0000-0000-000000000001";
        const userId = "offline-composer-fixture-user";
        if (offlineNavigation || (localTurn && current)) {
            // A simulated sign-out at Send revokes the overlay. Keep native loopback dispatch on its API key.
            if (!window.restoreAcceptanceAccount) {
                const read = scope.get;
                scope.get = function (atom, ...args) {
                    if (atom === a.chatGptAuthenticatedAccountId$) return accountId;
                    if (atom === a.chatGptAuthenticatedUserId$) return userId;
                    return read.call(this, atom, ...args);
                };
                window.restoreAcceptanceAccount = () => {
                    scope.get = read;
                    delete window.restoreAcceptanceAccount;
                };
            }
        } else {
            const { native, identity } = authState(a, candidates[0]);
            window.restoreAcceptanceAccount ??= () => scope.set(identity, native);
            scope.set(identity, {
                ...native,
                authenticatedAccountId: accountId,
                authenticatedUserId: userId,
                userId,
            });
        }
        return {
            accountId: scope.get(a.chatGptAuthenticatedAccountId$),
            userId: scope.get(a.chatGptAuthenticatedUserId$),
        };
    };
    return call(seed, { worktreePicker, offlineNavigation, localTurn });
}

export { connect, mark, model, modelSeen, seedIdentity, targets, until };

export async function seedWindowPlatform(client) {
    assert.equal(process.platform, "linux");
    assert.equal(await readlink(`/proc/${process.env.APP_PID}/exe`), "/usr/lib/chatgpt/ChatGPT");
    await client.call((platform) => {
        if (window.__officialPlatform && window.__officialPlatform !== platform)
            throw new Error("Isolated window platform mismatch");
        window.__officialPlatform = platform;
    }, process.platform);
}

export async function openNativeWindow() {
    if (window.electronBridge.getInitialSidebarBootstrap) {
        return window.electronBridge.sendMessageFromView({ type: "open-in-new-window", path: "/" });
    }
    const script = document.querySelector('script[type=module][src*="/assets/348410."]');
    const loader = (await import(script.src)).__webpack_require__;
    const id = script.src === "app://-/assets/348410.31468bbfc6.js" ? "J3me" : "GaA7";
    if (!Object.hasOwn(loader.c, id) || loader.c[id].id !== id)
        throw Error("Missing desktop application service");
    await loader.c[id].exports.appServices.desktopApplication.openInNewWindow({ path: "/" });
}

export async function captureWindow(client, name) {
    if (!process.env.CAPTURE_WINDOW) return;
    assert.match(name, /^[a-z0-9-]+$/);
    await sleep(350);
    const { data } = await client.send("Page.captureScreenshot", { format: "png" });
    await writeFile(`/tmp/screenshots/${name}.png`, Buffer.from(data, "base64"));
}

export async function enterEnhancer(client) {
    const mode = `document.querySelector('[data-sidebar-navigation-root="true"] nav button[aria-haspopup="menu"][data-size="lg"][data-optically-align="start"]')`;
    const active = `document.querySelector('[data-codex-enhancer-tasks]')?.shadowRoot?.getElementById('board-expand')?.checkVisibility({ visibilityProperty:true })`;
    if (await client.evaluate(active)) return;
    await until(
        () =>
            client.evaluate(
                `Boolean(${mode} && document.querySelector('[data-codex-enhancer-product-mode]'))`,
            ),
        "native mode picker",
    );
    await client.evaluate(`${mode}.focus()`);
    for (const type of ["keyDown", "keyUp"])
        await client.send("Input.dispatchKeyEvent", {
            type,
            key: "Enter",
            windowsVirtualKeyCode: 13,
        });
    await until(
        () => client.evaluate(`Boolean(document.querySelector('[data-codex-enhancer-choice]'))`),
        "Enhancer choice",
    );
    await client.evaluate(`document.querySelector('[data-codex-enhancer-choice]').click()`);
    await until(
        () => client.evaluate(`${active} && ${mode}.ariaExpanded === 'false'`),
        "Enhancer sidebar",
    );
}

function drawerHandlePoint(client) {
    return until(
        () =>
            client.call(() => {
                const container = document.querySelector("[data-codex-enhancer-tasks]");
                const root = container?.shadowRoot;
                const handle = root?.getElementById("board-expand");
                if (!handle?.checkVisibility({ visibilityProperty: true })) return;
                const rect = handle.getBoundingClientRect();
                const x = rect.x + rect.width / 2;
                const y = rect.y + rect.height / 2;
                if (
                    document.elementFromPoint(x, y) === container &&
                    root.elementFromPoint(x, y) === handle
                )
                    return { x, y };
            }),
        "pointer on drawer handle",
    );
}

export async function openDrawer(client, { growList = false } = {}) {
    await enterEnhancer(client);
    const point = await drawerHandlePoint(client);
    const pointer = (type) =>
        client.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
    await pointer("mouseMoved");
    try {
        if (growList) {
            const hit = await client.call(async ({ x, y }) => {
                const container = document.querySelector("[data-codex-enhancer-tasks]");
                const scroll = container.parentElement;
                if (scroll.scrollHeight > scroll.clientHeight)
                    throw Error("Expected a short session list");
                container.style.minHeight = `${scroll.clientHeight + 100}px`;
                await new Promise((done) =>
                    requestAnimationFrame(() => requestAnimationFrame(done)),
                );
                const root = container.shadowRoot;
                return (
                    scroll.scrollHeight > scroll.clientHeight &&
                    document.elementFromPoint(x, y) === container &&
                    root.elementFromPoint(x, y) === root.getElementById("board-expand")
                );
            }, point);
            assert.ok(hit, "the same pointer must still reach the drawer after the list grows");
        }
        await pointer("mousePressed");
        await pointer("mouseReleased");
    } finally {
        if (growList)
            await client.evaluate(
                `document.querySelector('[data-codex-enhancer-tasks]').style.removeProperty('min-height')`,
            );
    }
    await until(
        () =>
            client.evaluate(
                `!!document.querySelector('[data-codex-enhancer-wide-board]')?.firstElementChild?.shadowRoot?.getElementById('board')`,
            ),
        "opened board drawer",
    );
}
