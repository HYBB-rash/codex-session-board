export type OwnerRejection =
    | "host-identity"
    | "package-identity"
    | "process-count"
    | "process-pid"
    | "process-birth"
    | "process-image"
    | "process-owner-query"
    | "process-arguments"
    | "user-session"
    | "listener-count"
    | "listener-address"
    | "listener-owner"
    | "listener-proof"
    | "listener-object"
    | "listener-table"
    | "connection-owner";

export interface PeerEvidence {
    source: "nettop" | "lsof";
    currentPaired: boolean;
    client: "websocket" | "target-list" | "other";
    serverCount: number;
    hostCount: number;
    holderCount: number;
}

export interface OwnerQuery {
    source: "GetOwnerSid";
    probePid: number;
    targetPid: number;
    candidates: number;
    hasCommand: boolean;
    failure: "not-found" | "owner-denied" | "exception";
}

export type ReportRejection = (why: OwnerRejection, detail?: PeerEvidence | OwnerQuery) => void;

export function refused(report: ReportRejection | undefined, reason: OwnerRejection): false {
    report?.(reason);
    return false;
}

type LauncherReason = "package" | "port-stale";
const marker = Symbol("launcher fault");

export function launcherFault(reason: LauncherReason, message: string) {
    return Object.assign(new Error(message), { [marker]: true, reason });
}

export function rejectedBuild(version: string, message: string) {
    return Object.assign(launcherFault("package", message), { version });
}

function isLauncherFault(error: unknown): error is ReturnType<typeof launcherFault> {
    return error instanceof Error && marker in error;
}

export function rejectedVersion(error: unknown) {
    if (
        isLauncherFault(error) &&
        error.reason === "package" &&
        "version" in error &&
        typeof error.version === "string" &&
        /^\d+\.\d+\.\d+(?:\.\d+)?$/.test(error.version)
    )
        return error.version;
    return undefined;
}

export function safeFault(error: unknown) {
    if (isLauncherFault(error)) return error.reason;
    if (!(error instanceof Error)) return "other";
    const code = (error as NodeJS.ErrnoException).code;
    if (
        code &&
        /^(?:ENOENT|EACCES|EPERM|ETIMEDOUT|EPIPE|ECONNRESET|EIO|EBUSY|ABORT_ERR|ERR_CHILD_PROCESS_STDIO_MAXBUFFER|ERR_IPC_CHANNEL_CLOSED)$/.test(
            code,
        )
    )
        return code;
    if (error instanceof SyntaxError) return "parse";
    if (error instanceof TypeError) return "type";
    if (error.name === "TimeoutError" || error.name === "AbortError") return error.name;
    if (/超时/.test(error.message)) return "timeout";
    if (/进程归属已变更/.test(error.message)) return "ownership";
    if (/主文档|主执行上下文|调试目标已更换/.test(error.message)) return "document";
    if (/已断开/.test(error.message)) return "disconnected";
    return "other";
}

export type ProbeStage = "eligibility" | "port-file" | "owner" | "port-reread";
export type PortFault =
    | {
          reason: OwnerRejection | "port-missing" | "port-invalid" | "port-changed" | "port-stale";
          peer?: PeerEvidence;
          query?: OwnerQuery;
      }
    | {
          reason: "probe-error";
          stage: ProbeStage;
          error: ReturnType<typeof safeFault>;
      };

export type PortCheck = { port: number; fault?: never } | { port: null; fault: PortFault };
