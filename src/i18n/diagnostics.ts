import { errorText } from "../error-text.js";
import type { LiveText } from "./core.js";
import { activityDiagnostics } from "./issues/activity.js";
import { archiveDiagnostics } from "./issues/archive.js";
import { archiveWindowDiagnostics } from "./issues/archiveWindow.js";
import { authorityDiagnostics } from "./issues/authority.js";
import { bridgeDetail, bridgeDiagnostics } from "./issues/bridge.js";
import { cloudDetail, cloudDiagnostics } from "./issues/cloud.js";
import { compatDetail, compatDiagnostics } from "./issues/compat.js";
import { desktopAdapterDiagnostics } from "./issues/desktopAdapter.js";
import { desktopRequestDiagnostics } from "./issues/desktopRequest.js";
import { desktopWorldDiagnostics } from "./issues/desktopWorld.js";
import { historyDiagnostics } from "./issues/history.js";
import { migrationDetail, migrationDiagnostics } from "./issues/migration.js";
import { nativeConnectionDetail, nativeConnectionDiagnostics } from "./issues/nativeConnection.js";
import { nativeWindowDiagnostics } from "./issues/nativeWindow.js";
import { projectDiagnostics } from "./issues/project.js";
import { runtimeDiagnostics } from "./issues/runtime.js";
import { serviceArchiveDiagnostics } from "./issues/serviceArchive.js";
import { serviceDetail } from "./issues/serviceDetail.js";
import { serviceEditDiagnostics } from "./issues/serviceEdit.js";
import { serviceHistoryDiagnostics } from "./issues/serviceHistory.js";
import { serviceHostDiagnostics } from "./issues/serviceHost.js";
import { sideChatDiagnostics } from "./issues/sideChat.js";
import { storageDiagnostics } from "./issues/storage.js";

const known = new Map([
    ...desktopAdapterDiagnostics,
    ...desktopRequestDiagnostics,
    ...nativeConnectionDiagnostics,
    ...runtimeDiagnostics,
    ...historyDiagnostics,
    ...desktopWorldDiagnostics,
    ...archiveWindowDiagnostics,
    ...archiveDiagnostics,
    ...storageDiagnostics,
    ...nativeWindowDiagnostics,
    ...projectDiagnostics,
    ...authorityDiagnostics,
    ...migrationDiagnostics,
    ...sideChatDiagnostics,
    ...serviceArchiveDiagnostics,
    ...serviceEditDiagnostics,
    ...serviceHostDiagnostics,
    ...activityDiagnostics,
    ...compatDiagnostics,
    ...bridgeDiagnostics,
    ...serviceHistoryDiagnostics,
    ...cloudDiagnostics,
]);
export function displayDiagnostic(source: string): string {
    return (
        known.get(source)?.() ??
        compatDetail(source) ??
        bridgeDetail(source) ??
        cloudDetail(source) ??
        nativeConnectionDetail(source) ??
        migrationDetail(source) ??
        serviceDetail(source, displayDiagnostic) ??
        source
    );
}

const localized = Symbol("localized error");
export function localizedError(render: () => string): Error {
    const error = Object.assign(new Error(), { [localized]: render });
    return Object.defineProperty(error, "message", { get: render, configurable: true });
}

export function diagnosticText(error: unknown): LiveText {
    if (error instanceof Error && localized in error && typeof error[localized] === "function")
        return () => error.message;
    const raw = errorText(error);
    return () => displayDiagnostic(raw);
}
