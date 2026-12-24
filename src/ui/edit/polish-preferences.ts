import { tryBrowserStorage } from "../shared/browser-storage";

export interface PolishPreferences {
    enabled: boolean;
    model: string | null;
}

function preferenceKey(scope: string) {
    return `codex-enhancer:sticky-polish:${scope}`;
}

export function polishPreferences(scope: string): PolishPreferences {
    const raw = tryBrowserStorage(() =>
        JSON.parse(localStorage.getItem(preferenceKey(scope)) || "null"),
    );
    const model: unknown = raw?.model;
    return {
        enabled: raw?.enabled !== false,
        model: typeof model === "string" && model.trim() ? model : null,
    };
}

export function setPolishPreferences(scope: string, value: PolishPreferences) {
    return (
        tryBrowserStorage(() => {
            localStorage.setItem(preferenceKey(scope), JSON.stringify(value));
            return true;
        }) === true
    );
}
