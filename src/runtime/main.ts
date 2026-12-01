import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import type { App, IpcMain, IpcMainEvent, Session, WebContents } from "electron";
import { boardDesktopRequest } from "../extensions/desktop/main.js";
import { inPlaceRuntime, logs, outputDir, stateDir } from "../installer/paths.js";
import { runningVersion } from "../installer/release/store.js";
import type { ExtensionApi, ExtensionModule, SidebarItemInput } from "./api.js";
import { createBoardBroker } from "./board/broker.js";
import { boardStorageChannels } from "./board/storage.js";
import { handleBoard, trustedAppFrame } from "./ipc/guard.js";
import {
    createSidebarRegistry,
    isRecord,
    type OwnedSidebarItem,
    type SidebarRegistry,
} from "./registry.js";

const requireFromHere = createRequire(__filename);
const runtimeDirectory = __dirname;
const preloadPath = path.join(runtimeDirectory, "preload.js");
const logPath = path.join(logs, "runtime.jsonl");
const shotDirectory = path.join(logs, "screenshots");

const electronExports = ["app", "BrowserWindow", "ipcMain", "session"] as const;
type ElectronModule = Pick<typeof import("electron"), (typeof electronExports)[number]>;

const screenshotNames: ReadonlyMap<unknown, string> = new Map([
    ["sidebar-mounted", "sidebar-mounted.png"],
    ["page-rendered", "session-board.png"],
    ["shell-observed", "shell-observed.png"],
    ["page-closed", "page-closed.png"],
]);

function log(event: string, detail: object = {}): void {
    fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
    fs.appendFileSync(
        logPath,
        `${JSON.stringify({ at: new Date().toISOString(), event, ...detail })}\n`,
        { mode: 0o600 },
    );
}

function readJson(filePath: string): unknown {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
}

function readAppInfo(app: App) {
    const resources = process.resourcesPath;
    const owlPath = path.join(resources, "owl-electron-app.json");
    const owlJson = fs.existsSync(owlPath) ? readJson(owlPath) : null;
    const { runtimeName } = isRecord(owlJson) ? owlJson : { runtimeName: undefined };
    const electronVersion = process.versions.electron ?? null;
    const runtimeType =
        (typeof runtimeName === "string" && runtimeName) ||
        (electronVersion ? "electron" : "unknown");
    let codexVersion: string;
    let chromiumVersion: string;
    if (process.platform === "darwin") {
        codexVersion = app.getVersion();
        chromiumVersion = process.versions.chrome ?? "unknown";
    } else {
        const metadataPath = path.join(resources, "linux-package-metadata.json");
        const metadata = readJson(metadataPath);
        const { version } = isRecord(metadata) ? metadata : { version: undefined };
        chromiumVersion = fs.readFileSync(path.join(resources, "..", "version"), "utf8").trim();
        if (typeof version !== "string") throw new Error(`version is missing in ${metadataPath}`);
        codexVersion = version;
    }
    return { codexVersion, runtimeType, chromiumVersion, electronVersion };
}

function loadExtension(file: string): ExtensionModule {
    const loaded: unknown = requireFromHere(file);
    if (!isRecord(loaded)) throw new Error(`extension is not an object: ${file}`);
    const { id, setup } = loaded;
    const extension: ExtensionModule = {};
    if (typeof id === "string") extension.id = id;
    if (typeof setup === "function") extension.setup = setup as (api: ExtensionApi) => void;
    return extension;
}

function loadExtensions(registry: SidebarRegistry, publish: () => void): string[] {
    const directory = path.join(outputDir, "extensions");
    const ids: string[] = [];
    if (!fs.existsSync(directory)) return ids;
    const directories = [
        directory,
        ...fs
            .readdirSync(directory, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => path.join(directory, entry.name)),
    ];
    for (const location of directories) {
        const file = path.join(location, "extension.js");
        if (!fs.existsSync(file)) continue;
        const extension = loadExtension(file);
        const extensionId = extension.id || path.basename(location);
        if (typeof extension.setup === "function") {
            const api: ExtensionApi = {
                log,
                ui: {
                    registerSidebarItem(item: SidebarItemInput) {
                        const remove = registry.register(extensionId, item);
                        publish();
                        return () => {
                            remove();
                            publish();
                        };
                    },
                },
            };
            extension.setup(api);
        }
        ids.push(extensionId);
    }
    return ids;
}

async function capture(contents: WebContents, fileName: string): Promise<void> {
    const image = await contents.capturePage();
    fs.mkdirSync(shotDirectory, { recursive: true });
    fs.writeFileSync(path.join(shotDirectory, fileName), image.toPNG());
    log("screenshot", { fileName, url: contents.getURL() });
}

function loadElectron(): ElectronModule {
    const loaded: unknown = requireFromHere("electron");
    if (!isRecord(loaded) || !electronExports.every((key) => key in loaded)) {
        throw new Error("electron did not export app, session, ipcMain, and BrowserWindow");
    }
    return loaded as unknown as ElectronModule;
}

function uiPayload(registry: SidebarRegistry): { items: OwnedSidebarItem[]; autoOpen: boolean } {
    return {
        items: registry.list(),
        autoOpen: process.env.CODEX_ENHANCER_AUTO_OPEN === "1",
    };
}

function liveAppContents(contents: WebContents) {
    return !contents.isDestroyed() && contents.getURL().startsWith("app://");
}

function broadcast(registry: SidebarRegistry, appContents: Set<WebContents>): void {
    const payload = uiPayload(registry);
    for (const contents of appContents) {
        if (!liveAppContents(contents)) {
            appContents.delete(contents);
            continue;
        }
        contents.send("codex-enhancer:ui-items", payload);
    }
}

function registerPreload(ses: Session, reason: string): void {
    if (typeof ses.registerPreloadScript === "function") {
        ses.registerPreloadScript({ type: "frame", filePath: preloadPath, id: "codex-enhancer" });
        log("preload-registered", { reason, via: "registerPreloadScript" });
        return;
    }
    const current = typeof ses.getPreloads === "function" ? ses.getPreloads() : [];
    if (!current.includes(preloadPath) && typeof ses.setPreloads === "function") {
        ses.setPreloads([preloadPath, ...current]);
        log("preload-registered", { reason, via: "setPreloads" });
    }
}

function installPreload(
    ses: Session | null | undefined,
    reason: string,
    registered: WeakSet<Session>,
): void {
    if (!ses || registered.has(ses)) return;
    try {
        registerPreload(ses, reason);
        registered.add(ses);
    } catch (error) {
        log("preload-register-failed", {
            reason,
            error: error instanceof Error ? error.stack : String(error),
        });
    }
}

function watchContents(app: App, appContents: Set<WebContents>, publish: () => void): void {
    app.on("web-contents-created", (_event, contents) => {
        function rememberContents() {
            if (!liveAppContents(contents)) return;
            appContents.add(contents);
            publish();
        }
        contents.on("did-finish-load", () => {
            log("did-finish-load", { id: contents.id, url: contents.getURL() });
            rememberContents();
        });
        contents.on("did-navigate", rememberContents);
        contents.on("destroyed", () => appContents.delete(contents));
    });
}

function rejectionDetail(event: IpcMainEvent): Record<string, unknown> {
    const frame = event.senderFrame;
    const parent =
        frame == null ? "missing-frame" : frame.parent === null ? "null" : typeof frame.parent;
    return { url: frame?.url ?? null, parent };
}

function trustedSender(event: IpcMainEvent): boolean {
    if (trustedAppFrame(event.senderFrame)) return true;
    log("ipc-rejected", rejectionDetail(event));
    return false;
}

function captureProof(
    event: IpcMainEvent,
    payload: unknown,
    BrowserWindow: ElectronModule["BrowserWindow"],
): void {
    if (!trustedSender(event)) return;
    const detail = isRecord(payload) ? payload : undefined;
    log("renderer-proof", detail ?? { payload: String(payload) });
    if (inPlaceRuntime) return;
    const { stage } = detail ?? { stage: undefined };
    const contents = event.sender;
    const bounds =
        contents.getOwnerBrowserWindow?.()?.getBounds() ||
        BrowserWindow.fromWebContents(contents)?.getBounds();
    if (bounds == null || bounds.width < 480) return;
    const fileName = screenshotNames.get(stage);
    if (fileName == null) return;
    capture(contents, fileName).catch((error: unknown) => {
        log("screenshot-failed", { error: String(error) });
    });
}

function registerIpc(
    ipcMain: IpcMain,
    registry: SidebarRegistry,
    BrowserWindow: ElectronModule["BrowserWindow"],
): void {
    ipcMain.handle("codex-enhancer:ui-items", (event) => {
        if (!trustedSender(event)) throw new Error("enhancer IPC rejected");
        return uiPayload(registry);
    });
    handleBoard(ipcMain, "board-desktop", boardDesktopRequest);
    const { desktop: storage } = boardStorageChannels(path.join(stateDir, "session-board"));
    for (const [channel, handle] of Object.entries(storage))
        handleBoard(ipcMain, channel, (_event, first, second) => handle(first, second));
    ipcMain.on("codex-enhancer:proof", (event, payload: unknown) => {
        captureProof(event, payload, BrowserWindow);
    });
}

function start(): void {
    if (inPlaceRuntime) process.env.CODEX_ENHANCER_STATE_DIR = stateDir;
    log("loader-entered", { pid: process.pid, execPath: process.execPath });
    const { app, session, ipcMain, BrowserWindow } = loadElectron();
    const info = readAppInfo(app);
    const registry = createSidebarRegistry();
    const appContents = new Set<WebContents>();
    const publish = (): void => broadcast(registry, appContents);
    const extensions = loadExtensions(registry, publish);
    log("main-loaded", {
        ...info,
        boardVersion: runningVersion(),
        extensions,
        items: registry.list().map((item) => item.id),
    });
    const registered = new WeakSet<Session>();
    app.on("session-created", (ses) => installPreload(ses, "session-created", registered));
    watchContents(app, appContents, publish);
    registerIpc(ipcMain, registry, BrowserWindow);
    const board = createBoardBroker();
    board.register(ipcMain);
    void board
        .listen(log)
        .catch((error: unknown) => log("board-listen-failed", { error: String(error) }));
    const installExisting = (): void =>
        installPreload(session.defaultSession, "default-session", registered);
    if (app.isReady()) installExisting();
    else app.whenReady().then(installExisting);
}

try {
    start();
} catch (error) {
    log("fatal", { error: error instanceof Error ? error.stack : String(error) });
}
