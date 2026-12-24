import { errorText } from "../error-text.js";
import type { LiveText } from "./core.js";
import { bridgeDetail, bridgeDiagnostics } from "./issues/bridge.js";
import { cloudDetail, cloudDiagnostics } from "./issues/cloud.js";
import { compatDetail, compatDiagnostics } from "./issues/compat.js";
import { serviceHistoryDiagnostics } from "./issues/serviceHistory.js";

const known = new Map([
    ...compatDiagnostics,
    ...bridgeDiagnostics,
    ...serviceHistoryDiagnostics,
    ...cloudDiagnostics,
]);
export function displayDiagnostic(source: string) {
    return (
        known.get(source)?.() ??
        compatDetail(source) ??
        bridgeDetail(source) ??
        cloudDetail(source) ??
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
