import { errorText } from "../error-text.js";
import { displayDiagnostic } from "../i18n/diagnostics.js";

export function reportCliFailure(error: unknown): void {
    console.error(displayDiagnostic(errorText(error)));
    process.exitCode = 1;
}
