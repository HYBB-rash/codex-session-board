import * as fs from "node:fs";
import * as path from "node:path";
import { sha256File } from "./asar.js";
import { type Detection, detect, findSystemApp } from "./detect.js";
import { type InstallState, readState } from "./install.js";
import { verifyBundleState } from "./mac/copy.js";
import { hasStartupLoader, requiresLoaderUpgrade } from "./startup-archive.js";

export interface Assessment {
    result: "not-installed" | "patch-stale" | "removed" | "installed";
    reasons: string[];
    hash?: string;
    sentinel?: boolean;
}

export interface StatusReport {
    state: InstallState | null;
    system: Detection;
    copy: Detection | null;
    assessment: Assessment;
    upstreamChanged: boolean;
}

export function assess(state: InstallState | null, current: Detection): Assessment {
    if (!state) return { result: "not-installed", reasons: [] };
    const archive = state.files.archive;
    const archivePath = path.join(state.target.path, archive.path);
    if (!fs.existsSync(archivePath)) {
        return { result: "patch-stale", reasons: ["archive-missing"] };
    }
    const hash = sha256File(archivePath);
    const sentinel = hasStartupLoader(archivePath, state.app.entry);
    const status = state.status === "removed" ? "removed" : "installed";
    const checks: [boolean, string][] =
        status === "removed"
            ? [
                  [hash !== archive.originalSha256, "archive-hash-differs-from-original"],
                  [sentinel, "loader-still-present"],
              ]
            : [
                  [hash !== archive.patchedSha256, "archive-hash-changed"],
                  [
                      requiresLoaderUpgrade(archivePath, state.patchVersion),
                      "loader-upgrade-required",
                  ],
                  [!sentinel, "loader-missing"],
                  [current.codexVersion !== state.app.codexVersion, "copy-version-changed"],
                  [current.runtimeType !== state.app.runtimeType, "runtime-type-changed"],
                  [current.archive.main !== state.app.entry, "startup-entry-changed"],
              ];
    const reasons = checks.flatMap(([failed, reason]) => (failed ? [reason] : []));
    return { result: reasons.length === 0 ? status : "patch-stale", reasons, hash, sentinel };
}

export function status(): StatusReport {
    const state = readState();
    const system = detect(findSystemApp().appDir);
    let copy: Detection | null = null;
    let assessment: Assessment = { result: "not-installed", reasons: [] };
    if (state && fs.existsSync(state.target.path)) {
        copy = detect(state.target.path);
        assessment = assess(state, copy);
        if (state.mac && assessment.result !== "patch-stale") {
            try {
                verifyBundleState(state.target.path, state);
            } catch {
                assessment.result = "patch-stale";
                assessment.reasons.push("macos-bundle-signature-changed");
            }
        }
    } else if (state) {
        assessment = { result: "patch-stale", reasons: ["test-copy-missing"] };
    }
    const upstreamChanged = Boolean(state && system.codexVersion !== state.source.codexVersion);
    return { state, system, copy, assessment, upstreamChanged };
}

export function formatStatus(report: StatusReport): string {
    const lines = [
        `result: ${report.assessment.result}`,
        `system version: ${report.system.codexVersion}`,
        `system runtime: ${report.system.runtimeType}`,
    ];
    if (report.upstreamChanged && report.state) {
        lines.push(
            `upstream changed: ${report.state.source.codexVersion} -> ${report.system.codexVersion}`,
        );
    }
    if (report.assessment.reasons.length > 0)
        lines.push(`reasons: ${report.assessment.reasons.join(", ")}`);
    if (report.copy) lines.push(`test copy: ${report.copy.appDir}`);
    return lines.join("\n");
}
