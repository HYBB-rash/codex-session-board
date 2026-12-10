import { join } from "node:path";
import { cachedCardAccess, cachedCardPresence, migratedState } from "../extensions/placement.js";
import { emptySideChatActivity } from "../extensions/side-chat.js";
import { replacePrivateJson } from "../installer/system-files.js";
import { object } from "./operations.js";
import { readPrivateJson } from "./service/private-file.js";

function offlineCard(row: unknown, requireIdentity = false) {
    const card = object<"id" | "title" | "state" | "projectAssignmentRevision">(row);
    if (!card) return null;
    if (requireIdentity && (typeof card.id !== "string" || typeof card.title !== "string"))
        return null;
    const { projectAssignmentRevision: _assignment, ...fields } = card;
    return {
        ...fields,
        sectionVersion: null,
        state: migratedState(card.state),
        sideChatActivity: emptySideChatActivity,
        ...cachedCardAccess,
        canRestore: false,
        archiveChecking: false,
        archiveReason: "Codex 窗口离线",
        ...cachedCardPresence,
    };
}

function readOnlySnapshot(value: unknown, capturedAt: number) {
    const current = object<"states" | "projectCatalog">(value);
    if (!current) return null;
    const { sessions, health, archivedSessions, todoSupported, hostTaskState } = current;
    const states = object<"to_archive">(current.states);
    const projectCatalog = object(current.projectCatalog);
    if (!states || !Array.isArray(sessions) || !object(health) || !projectCatalog) return null;
    const cards = sessions.map((row) => offlineCard(row, true));
    if (cards.includes(null)) return null;
    const { to_archive: _archive, ...visibleStates } = states;
    return {
        ...current,
        states: visibleStates,
        health: {
            ...cachedHealth(health),
            error:
                hostTaskState === true
                    ? "Codex 窗口离线"
                    : "Codex 窗口离线，显示此前读取的只读快照",
            lastSuccessAt: capturedAt / 1000,
            scanComplete: false,
            runtimeVerified: false,
            nativeVerified: false,
            connected: false,
            cached: true,
            capturedAt,
        },
        projectCatalog: { ...projectCatalog, cached: true, pending: false },
        sessions: hostTaskState === true ? [] : cards,
        ...(Object.hasOwn(current, "recoveringSessions") && { recoveringSessions: [] }),
        ...(typeof todoSupported === "boolean" && { todoSupported: false }),
        archivedSessions:
            hostTaskState === true
                ? []
                : Array.isArray(archivedSessions)
                  ? archivedSessions.map((row) => offlineCard(row)).filter((card) => card !== null)
                  : archivedSessions,
        offline: true,
    };
}

function stripSideChatDiagnostics(value: unknown) {
    const {
        sideChatCoverage: _coverage,
        sideChatError: _error,
        ...fields
    } = object<"sideChatCoverage" | "sideChatError" | "remoteConnections">(value) ?? {};
    return fields;
}

function cachedHealth(health: unknown) {
    const { remoteConnections, ...fields } = stripSideChatDiagnostics(health);
    return {
        ...fields,
        remoteConnections: Array.isArray(remoteConnections)
            ? remoteConnections.map(stripSideChatDiagnostics)
            : remoteConnections,
    };
}

export function writeCache(directory: string, accountKey: string, value: unknown): void {
    const cachedAt = Date.now();
    const data = readOnlySnapshot(value, cachedAt);
    if (!data) return;
    replacePrivateJson(join(directory, "board-offline.json"), { accountKey, cachedAt, data });
}

export function readCache(directory: string, accountKey: string | undefined): unknown {
    if (!accountKey) return null;
    const file = readPrivateJson(
        join(directory, "board-offline.json"),
        64 * 1024 * 1024,
        "看板离线快照权限或大小无效",
    );
    const saved = object<"accountKey" | "cachedAt" | "data">(file?.value);
    return saved?.accountKey === accountKey && typeof saved.cachedAt === "number"
        ? readOnlySnapshot(saved.data, saved.cachedAt)
        : null;
}
