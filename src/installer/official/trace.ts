import { randomUUID } from "node:crypto";
import { join } from "node:path";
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
    let first: ExitReason | undefined;
    function event(name: string, fields: object = {}) {
        try {
            write(name, {
                ...fields,
                run,
                role,
                pid: process.pid,
                elapsedMs: Math.round(performance.now() - start),
                monoMs: Number(process.hrtime.bigint() / 1000000n),
            });
        } catch {
            process.emitWarning("无法记录官方窗口诊断。");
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
