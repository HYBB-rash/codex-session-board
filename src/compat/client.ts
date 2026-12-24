import { realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { compatIssue } from "../i18n/wire/compat.js";
import { hostUnavailableError } from "./board-availability.js";
import { jsonRequest } from "./http-request.js";
import type { BoardRequest } from "./operations.js";
import { object } from "./operations.js";
import { publicResult } from "./protocol.js";
import {
    expectedServiceBuild,
    readServiceIdentity,
    sameServiceIdentity,
    serviceConfiguration,
} from "./service/identity.js";
import { type Receipt, readActiveReceipt, readReceipt } from "./service/receipt.js";

interface StopResult {
    running: false;
    stopped: true;
    instance: string;
}

export interface BoardClient {
    url: string;
    request: BoardRequest;
    stop(): Promise<StopResult>;
}

async function fetchLocal(path: string, receipt: Receipt, body?: object): Promise<unknown> {
    if (!/^\/api\/[a-z/-]+$/.test(path)) throw new Error(compatIssue.invalidPath);
    const headers = { Authorization: `Bearer ${receipt.clientToken}` };
    const url = new URL(path, receipt.url);
    let response: Response;
    try {
        response = await fetch(url, {
            ...jsonRequest(body, headers),
            signal: AbortSignal.timeout(45000),
        });
    } catch (error) {
        if (error instanceof TypeError) throw hostUnavailableError();
        throw error;
    }
    if (response.headers.get("X-Board-Instance") !== receipt.instance)
        throw new Error(compatIssue.replaced);
    const result: unknown = await response.json();
    if (!response.ok) {
        if (response.status === 503) throw hostUnavailableError();
        const message = object<"error">(result)?.error;
        throw new Error(typeof message === "string" ? message : compatIssue.failed);
    }
    return publicResult(path, result);
}

async function discoverBoard(stateDir: string) {
    const nested = join(stateDir, "session-board");
    const nestedReceipt = readReceipt(nested);
    const receiptDirectory = nestedReceipt ? nested : stateDir;
    const receipt = readActiveReceipt(receiptDirectory);
    if (!receipt) throw hostUnavailableError();
    const directory = realpathSync(receiptDirectory);
    if (receipt.service && receipt.service.directory !== directory) {
        throw new Error(compatIssue.state);
    }
    const information = object<"app" | "instance" | "url" | "pid" | "service">(
        await fetchLocal("/api/info", receipt),
    );
    if (
        information?.app !== receipt.app ||
        information.instance !== receipt.instance ||
        information.url !== receipt.url
    )
        throw new Error(compatIssue.identity);
    if (receipt.service) {
        const identity = readServiceIdentity(information.service);
        if (
            !identity ||
            information.pid !== receipt.pid ||
            !sameServiceIdentity(receipt.service, identity)
        )
            throw new Error(compatIssue.identity);
    }
    const stateRoot = nestedReceipt
        ? realpathSync(stateDir)
        : basename(directory) === "session-board"
          ? dirname(directory)
          : directory;
    return { directory, stateRoot, receipt };
}

async function stopReceipt(directory: string, receipt: Receipt): Promise<StopResult> {
    const accepted = object<"instance" | "stopping" | "stopped">(
        await fetchLocal("/api/service/stop", receipt, {
            instance: receipt.instance,
            pid: receipt.pid,
        }),
    );
    if (
        accepted?.instance !== receipt.instance ||
        (accepted.stopping !== true && accepted.stopped !== true)
    ) {
        throw new Error(compatIssue.stop);
    }
    const deadline = performance.now() + 45000;
    while (performance.now() < deadline) {
        if (readActiveReceipt(directory)?.instance !== receipt.instance)
            return { running: false, stopped: true, instance: receipt.instance };
        await delay(50);
    }
    throw new Error(compatIssue.exit);
}

export async function stopBoard(stateDir: string): Promise<StopResult> {
    const { directory, receipt } = await discoverBoard(stateDir);
    return stopReceipt(directory, receipt);
}

export async function connectBoard(stateDir: string): Promise<BoardClient> {
    const { directory, stateRoot, receipt } = await discoverBoard(stateDir);
    const { service } = receipt;
    if (!service || service.build !== expectedServiceBuild(stateRoot))
        throw new Error(compatIssue.version);
    const config = serviceConfiguration(directory);
    const actualPort = Number(new URL(receipt.url).port || 80);
    if (service.port !== 0 && (service.port !== config.port || actualPort !== config.port))
        throw new Error(compatIssue.port);
    if (service.config !== config.digest) throw new Error(compatIssue.config);
    return {
        url: receipt.url,
        request: (path, body) => fetchLocal(path, receipt, body),
        stop: () => stopReceipt(directory, receipt),
    };
}
