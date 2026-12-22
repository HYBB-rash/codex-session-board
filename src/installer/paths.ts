import { homedir } from "node:os";
import * as path from "node:path";
import { IN_PLACE_ROOT } from "./constants.js";
import { desktopStateRoot, packagedNode } from "./desktop-layout.js";
import { isSha256 } from "./file-hash.js";

export function inPlaceUserDirectory(): string {
    const { XDG_STATE_HOME: xdg } = process.env;
    return path.join(
        xdg && path.isAbsolute(xdg) ? xdg : path.join(homedir(), ".local/state"),
        "codex-enhancer/in-place",
    );
}

export function inPlaceReleaseStore(): string {
    return path.join(IN_PLACE_ROOT, "state/releases");
}

export const outputDir = path.resolve(__dirname, "..");
const releaseRoot = path.resolve(outputDir, "..");
const parent = path.dirname(releaseRoot);
const runningInstalledRelease =
    isSha256(path.basename(releaseRoot)) &&
    path.basename(parent) === "releases" &&
    path.basename(path.dirname(parent)) === "state";
export const root = runningInstalledRelease ? path.resolve(parent, "../..") : releaseRoot;
export const bundledDesktop = path.relative(packagedNode(releaseRoot), process.execPath) === "";
const writableRoot = bundledDesktop ? desktopStateRoot() : root;
export const runtimeMain = path.join(outputDir, "runtime", "main.js");
export const inPlaceRuntime = runningInstalledRelease && root === IN_PLACE_ROOT;
export const stateDir = inPlaceRuntime ? inPlaceUserDirectory() : path.join(writableRoot, "state");
export const windowStateDir = path.join(stateDir, "window-v2");
export const testApp = path.join(
    stateDir,
    process.platform === "darwin" ? "Codex Enhancer.app" : "test-app",
);
export const backupDir = path.join(root, "state", "backups");
export const installState = path.join(root, "state", "install.json");
export const logs = inPlaceRuntime ? path.join(stateDir, "logs") : path.join(writableRoot, "logs");
export const userData = path.join(root, "state", "user-data");
export const codexHome = path.join(root, "state", "codex-home");
export const xdgConfig = path.join(root, "state", "xdg-config");
