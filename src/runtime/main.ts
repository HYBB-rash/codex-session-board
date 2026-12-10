import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import type { App, BrowserWindow, IpcMain, IpcMainEvent, Session, WebContents } from "electron";
import { readAppMetadata } from "../installer/detect.js";
import { inPlaceRuntime, logs, outputDir, stateDir } from "../installer/paths.js";
import { runningVersion } from "../installer/release/store.js";
import { processLog } from "../installer/system-files.js";
import type { ExtensionApi, ExtensionModule } from "./api.js";
import {
    boardLedgerChannel,
    boardStorageChannels,
    cloudRecordsChannel,
    verifyLedgerAccount,
} from "./board/authority/storage.js";
import { createBoardBroker } from "./board/broker.js";
import {
    cloudConfirmationChannel,
    cloudRecordsChangedChannel,
} from "./board/cloud-confirmation.js";
import { createCloudHost } from "./board/cloud-host.js";
import { boardFrame, handleBoard, trustedAppFrame } from "./ipc/guard.js";
import {
    createSidebarRegistry,
    isRecord,
    type OwnedSidebarItem,
    type SidebarRegistry,
} from "./registry.js";

const requireFromHere = createRequire(__filename);
const runtimeDirectory = __dirname;
const preloadPath = path.join(runtimeDirectory, "preload.js");
const log = processLog(path.join(logs, "runtime.jsonl"));
const shotDirectory = path.join(logs, "screenshots");

const electronExports = ["app", "BrowserWindow", "ipcMain", "session"] as const;
type ElectronModule = Pick<typeof import("electron"), (typeof electronExports)[number]>;

const screenshotNames: ReadonlyMap<unknown, string> = new Map([
    ["sidebar-mounted", "sidebar-mounted.png"],
    ["page-rendered", "session-board.png"],
    ["shell-observed", "shell-observed.png"],
    ["page-closed", "page-closed.png"],
]);

function readAppInfo(app: App) {
    const resources = process.resourcesPath;
    const owlPath = path.join(resources, "owl-electron-app.json");
    const runtimeName = fs.existsSync(owlPath) ? readAppMetadata(owlPath, "runtimeName") : null;
    const electronVersion = process.versions.electron ?? null;
    const runtimeType = runtimeName || (electronVersion ? "electron" : "unknown");
    let codexVersion: string;
    let chromiumVersion: string;
    if (process.platform === "darwin") {
        codexVersion = app.getVersion();
        chromiumVersion = process.versions.chrome ?? "unknown";
    } else {
        const metadataPath = path.join(resources, "linux-package-metadata.json");
        const version = readAppMetadata(metadataPath, "version");
        chromiumVersion = fs.readFileSync(path.join(resources, "..", "version"), "utf8").trim();
        if (version === null) throw new Error(`version is missing in ${metadataPath}`);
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

function loadExtensions(registry: SidebarRegistry): string[] {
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
        extension.setup?.({
            log,
            ui: { registerSidebarItem: (item) => registry.register(extensionId, item) },
        });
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

function rejectionDetail(event: Pick<IpcMainEvent, "senderFrame">): Record<string, unknown> {
    const frame = event.senderFrame;
    const parent =
        frame == null ? "missing-frame" : frame.parent === null ? "null" : typeof frame.parent;
    return { url: frame?.url ?? null, parent };
}

function trustedSender(event: Pick<IpcMainEvent, "senderFrame">): boolean {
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
    const contents = event.sender as WebContents & {
        getOwnerBrowserWindow?(): BrowserWindow | null;
    };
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
    appContents: Set<WebContents>,
): void {
    ipcMain.handle("codex-enhancer:ui-items", (event) => {
        if (!trustedSender(event)) throw new Error("enhancer IPC rejected");
        return uiPayload(registry);
    });
    const directory = path.join(stateDir, "session-board");
    function publishBoardEvent(channel: string, value: unknown) {
        for (const contents of appContents) {
            if (!liveAppContents(contents)) continue;
            try {
                contents.send(channel, value);
            } catch {}
        }
    }
    const storage = boardStorageChannels(directory, "desktop", () =>
        publishBoardEvent(cloudRecordsChangedChannel, null),
    );
    const cloud = createCloudHost(
        directory,
        (account) => storage.get("codex-enhancer:board-config")?.(account),
        (revision) => publishBoardEvent(cloudConfirmationChannel, revision),
    );
    handleBoard(ipcMain, "codex-enhancer:board-desktop", (event, command) =>
        cloud.desktop(command, (script) => event.sender.executeJavaScript(script), event.sender),
    );
    handleBoard(ipcMain, "codex-enhancer:cloud-pending-writes", (event, scope) =>
        cloud.pending(scope, (script) => event.sender.executeJavaScript(script)),
    );
    handleBoard(ipcMain, "codex-enhancer:cloud-catalogue", (event, scope, value) =>
        cloud.catalogue(scope, value, (script) => event.sender.executeJavaScript(script)),
    );
    handleBoard(ipcMain, "codex-enhancer:cloud-directory", (event, scope, force) =>
        cloud.directory(scope, force, (script) => event.sender.executeJavaScript(script)),
    );
    handleBoard(ipcMain, cloudConfirmationChannel, (event, scope, revision) =>
        cloud.confirmation(scope, revision, (script) => event.sender.executeJavaScript(script)),
    );
    handleBoard(ipcMain, "codex-enhancer:cloud-workspace", async (event, input) => {
        const setting = await cloud.setWorkspace(input, (script) =>
            event.sender.executeJavaScript(script),
        );
        publishBoardEvent("codex-enhancer:cloud-workspace", setting);
    });
    for (const [channel, handle] of storage)
        handleBoard(ipcMain, channel, async (event, first, second) => {
            const execute = (script: string) => event.sender.executeJavaScript(script);
            if (channel === cloudRecordsChannel) return cloud.records(first, execute, handle);
            if (channel === boardLedgerChannel) {
                await verifyLedgerAccount(first, execute);
                if (!boardFrame(event)) throw new Error("enhancer IPC rejected");
            }
            return handle(first, second);
        });
    ipcMain.on("codex-enhancer:proof", (event, payload: unknown) => {
        captureProof(event, payload, BrowserWindow);
    });
}

function start(): void {
    if (inPlaceRuntime) process.env.CODEX_ENHANCER_STATE_DIR = stateDir;
    log("loader-entered", { pid: process.pid, execPath: process.execPath });
    const { app, session, ipcMain, BrowserWindow } = loadElectron();
    const info = readAppInfo(app);
    const appContents = new Set<WebContents>();
    const publish = (): void => broadcast(registry, appContents);
    const registry = createSidebarRegistry(publish);
    const extensions = loadExtensions(registry);
    log("main-loaded", {
        ...info,
        boardVersion: runningVersion(),
        extensions,
        items: registry.list().map((item) => item.id),
    });
    const registered = new WeakSet<Session>();
    app.on("session-created", (ses) => installPreload(ses, "session-created", registered));
    watchContents(app, appContents, publish);
    registerIpc(ipcMain, registry, BrowserWindow, appContents);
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
