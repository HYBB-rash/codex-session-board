import { offlineSnapshot } from "../../../compat/board-availability.js";
import { jsonRequest } from "../../../compat/http-request";
import { localizedError } from "../../../i18n/diagnostics";
import { standalone } from "../../../i18n/standalone";
import { compatIssue } from "../../../i18n/wire/compat.js";
import type { BoardRequest } from "../../controller";
import { setupPwa } from "../../install";
import { mountBoardPage } from "../../mount";

const browserRequest = { ...jsonRequest(), cache: "no-store" } as const;

async function requestToken(signal?: AbortSignal): Promise<string> {
    const response = await fetch("/api/info", { ...browserRequest, ...(signal && { signal }) });
    if (!response.ok) throw new Error(compatIssue.disconnected);
    const result = await response.json();
    if (typeof result.requestToken !== "string") throw localizedError(() => standalone("token"));
    return result.requestToken;
}

const transport: BoardRequest = async (path, body, _origin, signal) => {
    const headers = body === undefined ? undefined : { "X-CSRF-Token": await requestToken(signal) };
    const snapshot = path === "/api/sessions" && body === undefined;
    const response = await fetch(path, {
        ...browserRequest,
        ...jsonRequest(body, headers),
        ...(signal && { signal }),
    }).catch((error: unknown) => {
        if (snapshot && error instanceof TypeError) return null;
        throw error;
    });
    if (!response || (snapshot && response.status === 503))
        return offlineSnapshot(compatIssue.disconnected);
    if (snapshot && (response.status === 401 || response.status === 403))
        return offlineSnapshot(compatIssue.expired);
    const value = await response.json();
    if (!response.ok)
        throw value.error ? new Error(value.error) : localizedError(() => standalone("local"));
    return value;
};

mountBoardPage(document.body, transport, { install: setupPwa() });
