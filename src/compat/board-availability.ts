import { wireDiagnostic } from "../i18n/diagnostics.js";

const unavailableHost = Symbol("unavailable board host");

export function hostUnavailableError() {
    return Object.assign(new Error(wireDiagnostic("open")), {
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
