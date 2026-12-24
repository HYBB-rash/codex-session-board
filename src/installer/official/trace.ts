import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { connectionText } from "../../i18n/command/connection.js";
import { sha256 } from "../file-hash.js";
import { logs } from "../paths.js";
import { processLog } from "../system-files.js";
import type { OfficialLaunch } from "./launch.js";
import { type PortCheck, type PortFault, safeFault } from "./proof.js";

export const boardLogPath = join(logs, "official-board.log");
export const logBoard = processLog(boardLogPath);

type ExitReason =
    | PortFault["reason"]
    | "stop-request"
    | "signal"
    | "parent-disconnected"
    | "launch-receipt"
    | "controller-receipt"
    | "mount-timeout"
    | "startup-failed"
    | "handoff-failed"
    | "supervision-failed";

export type BoardTrace = ReturnType<typeof boardTrace>;

export function boardTrace(
    role: "launcher" | "controller",
    run: string = randomUUID(),
    write = logBoard,
) {
    const start = performance.now();
    const processOrigin = Math.round(performance.timeOrigin);
    let warned = false;
    let first: ExitReason | undefined;
    function event(name: string, fields: object = {}) {
        try {
            write(name, {
                ...fields,
                run,
                role,
                pid: process.pid,
                processOrigin,
                elapsedMs: Math.round(performance.now() - start),
                monoMs: Number(process.hrtime.bigint() / 1000000n),
            });
        } catch {
            if (warned) return;
            warned = true;
            process.emitWarning(connectionText("diagnostic"));
        }
    }
    function stop(reason: ExitReason, fields: object = {}) {
        if (first) return;
        first = reason;
        event("controller-stopping", { ...fields, reason });
    }
    function failure(phase: string, error: unknown) {
        event("serve-failed", { phase, reason: first, error: safeFault(error) });
    }
    function identity(launch: OfficialLaunch, birth?: string) {
        event("host-bound", {
            hostPid: launch.pid,
            hostBirth: sha256(JSON.stringify([launch.pid, launch.created])),
            ...(birth && { controllerBirth: sha256(JSON.stringify([process.pid, birth])) }),
        });
    }
    return {
        run,
        event,
        stop,
        failure,
        identity,
        get reason() {
            return first;
        },
    };
}

export function controllerPort(trace: BoardTrace, read: () => PortCheck) {
    let port: number | undefined;
    let peakMs = 0;
    return (phase: "startup" | "before-targets" | "after-targets") => {
        const started = performance.now();
        const { port: next, fault } = read();
        const durationMs = Math.round(performance.now() - started);
        if (fault) {
            trace.stop(fault.reason, { ...fault, phase, durationMs });
            return null;
        }
        if (port !== undefined && next !== port) {
            trace.stop("port-changed", { phase, durationMs });
            return null;
        }
        if (port === undefined || durationMs >= Math.max(1500, peakMs * 2)) {
            peakMs = durationMs;
            trace.event("port-verified", { phase, durationMs });
        }
        port = next;
        return next;
    };
}

export function childTrace() {
    const { CODEX_ENHANCER_LAUNCH_RUN: run } = process.env;
    const trace = boardTrace(
        "controller",
        run && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(run) ? run : undefined,
    );
    process.once("exit", (code) => trace.event("controller-exit", { code, reason: trace.reason }));
    return trace;
}

export function observeChild(child: ChildProcess, trace: BoardTrace) {
    trace.event("child-created", { childPid: child.pid });
    let failed = false;
    child.once("error", (error) => {
        failed = true;
        trace.event("child-error", { error: safeFault(error) });
    });
    child.once("exit", (code, signal) =>
        trace.event("child-exit", { code, signal, childPid: child.pid }),
    );
    return () => failed || child.exitCode !== null || child.signalCode !== null;
}

export type PageTrace = ReturnType<typeof pageTrace>;

export function pageTrace(trace: BoardTrace, id: string, attempt: number) {
    const page = sha256(JSON.stringify([trace.run, id]));
    let ended = false;
    let mounted = false;
    let phase = "attach";
    let verified = false;
    let peakMs = 0;
    let generation: string | undefined;
    function event(name: string, fields: object = {}) {
        trace.event(name, { ...fields, page, attempt, generation });
    }
    function end(reason: string, fields: object = {}) {
        if (ended) return;
        ended = true;
        event("page-ended", { phase, mounted, reason, ...fields });
    }
    event("page-attempt");
    return {
        event,
        end,
        stage(next: string) {
            phase = next;
        },
        bound(frame: string, loader: string, context: string) {
            generation = sha256(JSON.stringify([trace.run, frame, loader, context]));
            event("document-bound");
        },
        ready(appPid: number) {
            mounted = true;
            phase = "monitor";
            event("board-injected", { appPid });
        },
        connection(read: () => PortCheck) {
            const start = performance.now();
            const { fault } = read();
            const durationMs = Math.round(performance.now() - start);
            if (fault) {
                end(fault.reason, { ...fault, durationMs });
                return false;
            }
            if (!ended && (!verified || durationMs >= Math.max(1500, peakMs * 2))) {
                peakMs = durationMs;
                verified = true;
                event("peer-verified", { durationMs });
            }
            return true;
        },
    };
}
