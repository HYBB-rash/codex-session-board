import { errorText } from "../../error-text.js";
import { startupText } from "../../i18n/command/startup.js";
import type { DesktopPrompt } from "./desktop-dialog.js";
import { supportedVersions } from "./desktop-setup.js";
import { rejectedVersion } from "./proof.js";

const unavailable = Symbol("board unavailable");
export function boardUnavailable(detail: string) {
    return new Error(detail, { cause: unavailable });
}

export function desktopFailure(
    error: unknown,
    action: string,
    version: string,
    targets: readonly string[],
): DesktopPrompt {
    const reason = errorText(error);
    if (action === "disable") return { title: startupText("checkDisabled"), text: reason };
    if (error instanceof Error && error.cause === unavailable)
        return {
            title: startupText("disconnected"),
            text: [startupText("quit"), startupText("signIn"), reason].join("\n\n"),
        };
    const source = error instanceof Error ? (error as NodeJS.ErrnoException) : undefined;
    if (source?.code === "ENOENT" && /^\/usr\/lib\/chatgpt(?:\/|$)/.test(source.path ?? ""))
        return {
            title: startupText("missing"),
            text: startupText("rpm"),
        };
    const candidate = rejectedVersion(error);
    const unknown = candidate && !targets.includes(candidate);
    return {
        title: unknown ? startupText("unsupported") : startupText("notStarted"),
        text: [
            unknown ? startupText("detected", { version: candidate }) : reason,
            startupText("enhancer", { version, supported: supportedVersions(targets) }),
            unknown ? startupText("wait") : startupText("normal"),
        ].join("\n\n"),
    };
}
