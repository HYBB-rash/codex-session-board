const unavailableHost = Symbol("unavailable board host");

export function hostUnavailableError() {
    return Object.assign(new Error("请打开装有 Enhancer 的 Codex 窗口"), {
        [unavailableHost]: true,
    });
}

export function isHostUnavailableError(error: unknown): error is Error {
    return error instanceof Error && unavailableHost in error;
}

export function offlineSnapshot(message: string) {
    return {
        offline: true,
        states: {},
        health: { connected: false, error: message },
        projectCatalog: { loaded: false, items: [] },
        sessions: [],
        archivedSessions: [],
        recoveringSessions: [],
    };
}
