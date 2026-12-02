const { spawn } = require("node:child_process");
const { once } = require("node:events");
const {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    writeFileSync,
} = require("node:fs");
const { join, resolve } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { app, BrowserWindow, protocol } = require("electron");

if (!process.argv[2] || readdirSync(process.argv[2]).length)
    throw new Error("Pass an empty temporary directory for the official fixture");
const root = resolve(process.argv[2]);
const dataDir = join(root, "electron-profile");
const official = join(root, "state", "official");
const receipt = join(official, "board.json");
const board = join(root, "dist", "installer", "official", "board.js");
const launcher = '[data-codex-enhancer-item="session-board"]';
const children = new Set();
const timeout = setTimeout(() => {
    console.error("Official preload reconnect timed out");
    app.exit(1);
}, 40000);
app.setPath("userData", dataDir);
app.commandLine.appendSwitch("remote-debugging-port", "0");
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true } },
]);

async function startService() {
    const child = spawn(
        process.execPath,
        [
            "-e",
            "require(process.argv[1]).serveOfficialBoard().catch(e => { console.error(e); process.exitCode = 1 })",
            board,
        ],
        { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: "inherit" },
    );
    children.add(child);
    child.once("exit", () => children.delete(child));
    const start = Date.now();
    while (Date.now() - start < 15000) {
        if (child.exitCode !== null) throw new Error(`official service exited ${child.exitCode}`);
        if (existsSync(receipt) && JSON.parse(readFileSync(receipt, "utf8")).pid === child.pid)
            return child;
        await delay(50);
    }
    throw new Error("official service did not register this attachment");
}

async function createWindow() {
    const html = `<nav><button data-sidebar-destination>Chats</button></nav><main data-app-shell-workspace></main>
        <script>window.electronBridge = { getInitialSidebarBootstrap: async () => ({ catalogHostIds: [] }) }</script>`;
    protocol.handle("app", () => new Response(html, { headers: { "Content-Type": "text/html" } }));
    const window = new BrowserWindow({
        show: false,
        webPreferences: { backgroundThrottling: false },
    });
    await window.loadURL("app://-/index.html");
    return (script) => window.webContents.executeJavaScript(script);
}

function prepareService() {
    mkdirSync(official, { recursive: true });
    cpSync(resolve("dist"), join(root, "dist"), {
        recursive: true,
        errorOnExist: true,
        force: false,
    });
    writeFileSync(
        join(official, "launch.json"),
        JSON.stringify({
            appDir: root,
            binary: process.execPath,
            pid: process.pid,
            dataDir,
            startedAt: new Date().toISOString(),
        }),
    );
}

async function exercise() {
    const run = await createWindow();
    prepareService();
    const first = await startService();
    await run(`window.fixtureDocument = document; window.fixtureOriginalHost = window.__codexEnhancerHost;
        window.fixtureOldIpc = window.__officialRequire("electron").ipcRenderer; true`);
    const closed = once(first, "exit");
    first.kill("SIGKILL");
    await closed;
    await run(
        `window.fixtureOldRequest = window.fixtureOldIpc.invoke("codex-enhancer:ui-items").then(() => "resolved", () => "cancelled"); true`,
    );
    await startService();
    const outcome = await run(`(async () => {
        const stale = await Promise.race([window.fixtureOldRequest, new Promise(resolve => setTimeout(() => resolve("pending"), 150))]);
        const current = await window.__officialRequire("electron").ipcRenderer.invoke("codex-enhancer:ui-items");
        document.querySelector(${JSON.stringify(launcher)}).click();
        return {
            sameDocument: window.fixtureDocument === document, newOwner: window.fixtureOriginalHost !== window.__codexEnhancerHost,
            stale, liveReply: current.items.some(item => item.id === "session-board"),
            launchers: document.querySelectorAll(${JSON.stringify(launcher)}).length,
            boardMounted: Boolean(document.querySelector("[data-codex-enhancer-page]")?.firstElementChild?.shadowRoot)
        };
    })()`);
    console.log(JSON.stringify(outcome));
    return (
        outcome.sameDocument &&
        outcome.newOwner &&
        outcome.stale === "cancelled" &&
        outcome.liveReply &&
        outcome.launchers === 1 &&
        outcome.boardMounted
    );
}

app.whenReady()
    .then(exercise)
    .then((ok) => app.exit(ok ? 0 : 1))
    .catch((error) => {
        console.error(error);
        app.exit(1);
    });
process.on("exit", () => {
    clearTimeout(timeout);
    for (const child of children) child.kill("SIGKILL");
});
