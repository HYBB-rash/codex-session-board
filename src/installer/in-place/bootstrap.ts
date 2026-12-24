import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { App } from "electron";
import { rpmCheckIssue, rpmCheckText } from "../../i18n/command/rpmCheck.js";
import { sha256File } from "../asar.js";
import { IN_PLACE_APP, IN_PLACE_ARCHIVE } from "../constants.js";
import { inPlaceReleaseStore, inPlaceUserDirectory } from "../paths.js";
import { releaseManifestName, verifyRelease } from "../release/manifest.js";
import { releasePointer } from "../release/store.js";
import { readInPlaceInstallation } from "./receipt.js";
import {
    assertCompatibleExecutables,
    assertSystemPath,
    readInPlaceBuildVersion,
} from "./target.js";
import { checkInPlaceUpgrade, incompatibleBuild } from "./watcher.js";

function archiveDigest(file: string): string {
    const original = require("original-fs") as typeof fs;
    return sha256File(file, original, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
}

export function readRuntimeFile(): string {
    const store = inPlaceReleaseStore();
    assertSystemPath(path.join(store, "active.json"), false);
    const pointer = releasePointer(store);
    if (!pointer) throw rpmCheckIssue("pointer");
    const release = path.join(store, pointer.current);
    assertSystemPath(path.join(release, releaseManifestName), false);
    verifyRelease(release, "in-place", pointer.current, () => rpmCheckIssue("fingerprint"));
    const runtime = path.join(release, "dist/runtime/main.js");
    assertSystemPath(runtime, false);
    return runtime;
}

export function notifyInPlace(message: string): void {
    execFileSync(
        "/usr/bin/notify-send",
        ["--app-name=Codex Enhancer", rpmCheckText("title"), message],
        {
            stdio: "ignore",
            timeout: 8000,
        },
    );
}

function showDisabled(version: string | undefined, error: unknown): void {
    const reason = error instanceof Error ? error.message : String(error);
    console.error("Codex Enhancer disabled", version, reason);
    const notice = incompatibleBuild(version, error);
    const electron = require("electron") as { app: App };
    void electron.app
        .whenReady()
        .then(() =>
            checkInPlaceUpgrade(
                inPlaceUserDirectory(),
                () => notice,
                ({ message }) => notifyInPlace(message),
            ),
        )
        .catch((failure: unknown) => console.error("Codex Enhancer notification failed", failure));
}

export function startInPlace(): void {
    let version: string | undefined;
    try {
        if (
            process.platform !== "linux" ||
            process.arch !== "x64" ||
            fs.realpathSync(process.execPath) !== path.join(IN_PLACE_APP, "ChatGPT") ||
            process.resourcesPath !== path.join(IN_PLACE_APP, "resources")
        )
            throw rpmCheckIssue("window");
        version = readInPlaceBuildVersion();
        const installation = readInPlaceInstallation();
        if (installation?.phase !== "installed") throw rpmCheckIssue("missing");
        if (installation.version !== version)
            throw rpmCheckIssue("replaced", { version: installation.version });
        assertCompatibleExecutables(process.execPath, version);
        const digest = archiveDigest(path.join(IN_PLACE_APP, IN_PLACE_ARCHIVE));
        if (digest !== installation.patched.sha256 && digest !== installation.nextPatched?.sha256)
            throw rpmCheckIssue("startup");
        const electron = require("electron") as {
            app?: App;
            session?: { defaultSession?: unknown };
        };
        if (
            typeof electron.app?.whenReady !== "function" ||
            typeof electron.app.on !== "function" ||
            !electron.session
        )
            throw rpmCheckIssue("api");
        require(readRuntimeFile());
    } catch (error) {
        showDisabled(version, error);
    }
}
