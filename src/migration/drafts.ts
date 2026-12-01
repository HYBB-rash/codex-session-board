import type { DraftRecord } from "../extensions/drafts.js";
import { parseProjectKeyPayload, projectKey } from "../extensions/project-identity.js";
import type { LegacyAccountBinding, LegacyImportDatabase } from "./projection.js";

function canonicalTarget(
    database: LegacyImportDatabase,
    requestId: string,
    alias: string,
): string | undefined {
    const raw = database.settings[`native_draft_v1:${requestId}`];
    if (!raw) return undefined;
    const record = JSON.parse(raw) as {
        operationId?: unknown;
        projectId?: unknown;
        stage?: unknown;
        target?: { projectId?: unknown };
    } | null;
    return record?.projectId === alias &&
        record.operationId === requestId &&
        (record.stage === "prepared" || record.stage === "opened") &&
        typeof record.target?.projectId === "string"
        ? record.target.projectId
        : undefined;
}

function draftProject(
    database: LegacyImportDatabase,
    binding: LegacyAccountBinding,
    alias: string,
    requestId: string,
): string | undefined {
    const prefix = ["target:", "remote:"].find((candidate) => alias.startsWith(candidate));
    if (!prefix) return projectKey(database.hostId, alias);
    const encoded = parseProjectKeyPayload(alias.slice(prefix.length));
    if (!encoded) return alias;
    const target = prefix === "target:";
    const [first, second, identifier] = encoded;
    const source = target ? first : second;
    if (
        encoded.length !== 3 ||
        (target ? second !== "targetServer" && second !== "targetLegacy" : first !== "codex") ||
        typeof source !== "string" ||
        typeof identifier !== "string" ||
        !Object.hasOwn(binding.hosts, source)
    ) {
        return undefined;
    }
    const host = binding.hosts[source] as string;
    const canonical =
        target && second === "targetLegacy"
            ? canonicalTarget(database, requestId, alias)
            : identifier;
    if (!canonical) return alias;
    return projectKey(host, canonical);
}

export function projectPendingDrafts(
    database: LegacyImportDatabase,
    binding: LegacyAccountBinding,
): DraftRecord[] {
    return Object.entries(database.settings).flatMap(([key, requestId]) => {
        if (!key.startsWith("draft_pending:") || !requestId) return [];
        const raw = database.settings[`draft_request:${requestId}`];
        if (!raw) return [];
        const entry = JSON.parse(raw) as Partial<DraftRecord> | null;
        if (
            entry?.project !== key.slice("draft_pending:".length) ||
            entry.requestId !== requestId ||
            (entry.stage !== "starting" && entry.stage !== "created")
        ) {
            return [];
        }
        const project = draftProject(database, binding, entry.project, requestId);
        return project
            ? [
                  {
                      project,
                      requestId,
                      stage: entry.stage,
                      threadId: typeof entry.threadId === "string" ? entry.threadId : null,
                      source: "legacy",
                  },
              ]
            : [];
    });
}
