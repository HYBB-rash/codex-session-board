import { errorText } from "../error-text.js";
import type { LiveText } from "./core.js";
import { compatDiagnostics } from "./issues/compat.js";

const known = new Map([...compatDiagnostics]);
export function displayDiagnostic(source: string) {
    return known.get(source)?.() ?? source;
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
