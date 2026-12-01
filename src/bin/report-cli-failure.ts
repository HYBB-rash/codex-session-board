import { errorText } from "../error-text.js";

export function reportCliFailure(error: unknown): void {
    console.error(errorText(error));
    process.exitCode = 1;
}
