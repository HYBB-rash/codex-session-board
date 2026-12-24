import type { BoardService } from "../../extensions/service.js";
import type { diagnosticLabel } from "../../i18n/health.js";
import type { BoardCatalog, HostCatalog, HostIdentity, HostOption } from "../browse/scope";
import type { BoardSnapshot } from "../controller";

type NativeHostHealth = Omit<
    ReturnType<BoardService["snapshot"]>["health"]["remoteConnections"][number],
    keyof HostIdentity | "catalog" | "sectionBindings"
>;
type NullableHealthFields = Exclude<
    keyof NativeHostHealth & ("error" | `${string}Error` | `last${string}At`),
    "taskStateError"
>;
type HostHealth = {
    [Field in keyof NativeHostHealth]?:
        | Exclude<NativeHostHealth[Field], undefined>
        | (Field extends NullableHealthFields ? null : never);
} & {
    nativeStageError?: string | null;
    writeError?: string | null;
    runtimeLastAt?: number | null;
    refreshing?: boolean;
};

export interface BoardHealth extends HostHealth {
    catalog?: HostCatalog;
    nativeConnections?: boolean;
    remoteError?: string | null;
    remoteCacheErrors?: unknown[];
    remoteConnections?: (HostIdentity & HostHealth & { catalog?: HostCatalog })[];
    remoteConnectionErrors?: (HostIdentity & { error?: string })[];
    remoteHosts?: (HostIdentity & { connectionRequired?: boolean; error?: string })[];
    remoteRegistry?: HostIdentity[];
    unsupportedRemoteHosts?: { hostId: string; hostLabel: string; reason: string }[];
}

type DiagnosticKind = keyof typeof diagnosticLabel.catalog | "deferred";
type Diagnostic = [kind: DiagnosticKind, error: string];
type PossibleDiagnostic = [kind: DiagnosticKind, error: string | false | null | undefined];
function diagnosticsFrom(entries: PossibleDiagnostic[]) {
    return entries.filter((entry): entry is Diagnostic => Boolean(entry[1]));
}

export interface HealthReport {
    key: string;
    label: string;
    status: string;
    advice?: string;
    ready?: boolean | undefined;
    attention: boolean;
    unread?: boolean;
    effects: string[];
    diagnostics: Diagnostic[];
    lastRead?: number | null | undefined;
    canConnect?: boolean;
    hostId?: string | undefined;
    unsupported?: boolean;
}

export interface HealthSources {
    snapshot(): BoardSnapshot;
    selectedHostLabel(): string;
    catalog: BoardCatalog;
    date(value?: number | null): string;
}

function readHostHealth(host: HostOption, sources: HealthSources) {
    const { health, projectCatalog } = sources.snapshot();
    const local = host.value === "local",
        rows = sources.catalog.hostSessions(host.value);
    const matchesHost = (item: HostIdentity) => item.hostId === host.hostId;
    const remote = health.remoteConnections?.find(matchesHost);
    const current: HostHealth = local ? health : (remote ?? {});
    const scan = health.remoteHosts?.find(matchesHost);
    const connection = health.remoteConnectionErrors?.find(matchesHost);
    const idle = !local && (host.enabled === false || !health.remoteRegistry?.some(matchesHost));
    const catalog = local ? undefined : remote?.catalog;
    const projectError = local ? projectCatalog.error : catalog?.error;
    const listError =
        current.error || connection?.error || (!scan?.connectionRequired && scan?.error);
    const activeRows = rows.filter((row) => !row.archived && row.presence !== "cachedUnknown");
    const readonly = activeRows.filter((row) => row.readOnly).length;
    const blocked = Boolean(
        current.writeError || (activeRows.length && readonly === activeRows.length),
    );
    const partial = Boolean(
        current.nativeStageError || (current.runtimeVerified && current.runtimeError),
    );
    return {
        host,
        local,
        rows,
        current,
        idle,
        catalog,
        projectCatalog,
        projectError,
        listError,
        blocked,
        readonly,
        partial,
    };
}

type HostReading = ReturnType<typeof readHostHealth>;

function summarizeDiagnostics(reading: HostReading) {
    const { catalog, current, projectError, listError, rows, idle, blocked, readonly } = reading;
    const catalogIssues = catalog?.issues
        ?.map((issue) => (typeof issue === "string" ? issue : JSON.stringify(issue)))
        .join("\n");
    const observedRuntime = current.lastScanAt || current.lastSuccessAt || current.runtimeLastAt;
    const diagnostics = diagnosticsFrom([
        ["sessions", listError],
        ["runtime", current.runtimeError],
        ["native", current.nativeError],
        ["records", current.taskStateError],
        ["deferred", current.deferredSectionError],
        ["updates", current.nativeStageError],
        ["writes", current.writeError],
        ["projects", projectError],
        ["ownership", catalogIssues],
        ["history", current.historyError],
        ["archives", current.archiveReadError],
        ["migration", current.archiveMigrationError],
    ]);
    if (catalog?.coverage) diagnostics.push(["coverage", JSON.stringify(catalog.coverage)]);
    const incomplete = current.lastScanAt && !current.scanComplete && !current.refreshing;
    const faults = diagnostics.some(
        ([kind]) =>
            kind !== "coverage" && kind !== "deferred" && (kind !== "runtime" || observedRuntime),
    );
    const pendingProject = rows.some((row) => row.projectIssue);
    const attention =
        !idle &&
        Boolean(
            faults ||
                current.deferredSectionError ||
                blocked ||
                readonly ||
                incomplete ||
                (catalog && !catalog.complete) ||
                pendingProject,
        );
    return { diagnostics, faults, pendingProject, attention };
}

type HostDiagnostics = ReturnType<typeof summarizeDiagnostics>;

function sessionReadIssue(current: HostHealth, hasSessions: boolean) {
    if (current.connected === false) return "暂时无法连接";
    if (!current.lastSuccessAt)
        return hasSessions ? "显示已有会话，更新时间待确认" : "正在等待读取会话";
    if (!current.scanComplete) return "会话列表尚未读取完整";
    if (!current.runtimeVerified) return "自动状态尚未连接";
    if (current.nativeSections && !current.nativeVerified) return "状态分组尚未确认";
    return undefined;
}

function listFailure({ catalog, rows }: HostReading) {
    if (catalog?.cached) return "会话列表暂时无法更新";
    return rows.length ? "会话列表暂时无法更新，显示已有记录" : "尚未读取会话，请检查连接";
}

function sessionStatus(reading: HostReading, diagnostic: HostDiagnostics) {
    const { current, rows, projectError, partial, blocked, readonly, listError } = reading;
    if (listError) return listFailure(reading);
    if (blocked) return "可以查看会话，暂时不能修改";
    if (readonly) return "部分会话暂时不能修改";
    if (partial) return "部分自动状态更新未完成";
    if (current.nativeError) return "状态分组暂不可读，保留上次位置";
    if (projectError) return "项目列表暂不可读，保留上次分类";
    if (diagnostic.pendingProject) return "部分会话的项目归属待确认";
    if (current.historyError) return "部分会话历史暂不可读，保留已有记录";
    if (current.taskStateError) return "暂时无法读取管理记录";
    if (current.archiveReadError || current.archiveMigrationError) return "归档记录尚未更新";
    return sessionReadIssue(current, rows.length > 0) ?? "会话列表已读取";
}

function projectReadStatus(catalog: BoardSnapshot["projectCatalog"]) {
    if (!catalog.loaded) return "项目列表尚未读取";
    if (catalog.pending) return "正在更新项目列表";
    if (catalog.incomplete) return "项目列表尚未读取完整";
    if (catalog.cached) return "显示上次项目列表";
    return undefined;
}

function catalogReadStatus(catalog: HostCatalog) {
    if (catalog.pending) return "正在更新主机目录";
    if (catalog.cached && catalog.capturedAt) return "显示上次主机目录快照";
    if (!catalog.complete) return "主机目录尚未读取完整";
    return "主机目录已读取完整";
}

function primaryHostStatus(reading: HostReading, diagnostic: HostDiagnostics): string {
    const { host, local, idle, rows, catalog, projectCatalog, listError, blocked, readonly } =
        reading;
    if (idle)
        return `${host.enabled === false ? "尚未连接" : "主机已移除"}${rows.length ? " · 显示缓存" : " · 尚未读取会话"}`;
    if (reading.current.deferredSectionError) return "待处理列表尚未更新";
    const canUseCatalog = !diagnostic.faults && !blocked && !readonly;
    if (local && canUseCatalog) {
        const project = projectReadStatus(projectCatalog);
        if (project) return project;
    }
    if (catalog?.error) return "主机目录暂时无法更新，保留上次结果";
    if (catalog && canUseCatalog && !listError && reading.current.connected !== false)
        return catalogReadStatus(catalog);
    return sessionStatus(reading, diagnostic);
}

function sessionListEffect({ idle, listError, current }: HostReading) {
    if (idle) return "只显示缓存，尚未确认更新";
    if (listError) return "暂时无法更新，保留已有记录";
    if (!current.lastSuccessAt) return "最近读取情况尚未确认";
    return current.scanComplete ? "已读取" : "尚未读取完整";
}

function sectionReadEffect({ idle, current }: HostReading) {
    if (!current.nativeSections) return "不使用原生分组";
    if (current.nativeError || !current.nativeVerified || idle) return "尚未确认更新，保留上次位置";
    return "已读回";
}

function readingEffects(reading: HostReading) {
    const { idle, current, partial, blocked, readonly } = reading;
    const runtime =
        idle || !current.runtimeVerified
            ? "尚未连接，保留原状态"
            : partial
              ? "部分更新未完成"
              : "已连接";
    const changes =
        idle || blocked ? "暂不可用" : readonly ? "部分会话只读" : "请以卡片上可用的操作为准";
    return [
        `会话列表：${sessionListEffect(reading)}`,
        `自动状态：${runtime}`,
        `状态分组：${sectionReadEffect(reading)}`,
        `修改与归档：${changes}`,
    ];
}

function hostEffects(
    reading: HostReading,
    diagnostic: HostDiagnostics,
    cachedProjects: boolean,
    date: HealthSources["date"],
) {
    const { catalog, projectError } = reading;
    const effects = readingEffects(reading);
    if (projectError || cachedProjects) effects.push("项目资料来自上次记录，暂未确认更新。");
    if (diagnostic.pendingProject)
        effects.push("有会话的项目归属待确认，可在此主机的全部项目中查看。");
    if (catalog) {
        effects.push(`目录快照时间：${date(catalog.capturedAt)}`);
        if (catalog.pending) effects.push("目录正在刷新，当前先显示上次可用结果。");
    }
    return effects;
}

function isReady(reading: HostReading, diagnostic: HostDiagnostics, cachedProjects: boolean) {
    const { catalog, current, idle, projectCatalog, rows } = reading;
    const projectReady = catalog
        ? catalog.complete &&
          !catalog.cached &&
          !catalog.pending &&
          !catalog.error &&
          !catalog.issues?.length
        : projectCatalog.loaded && !projectCatalog.error && !projectReadStatus(projectCatalog);
    return (
        !idle &&
        current.connected !== false &&
        !diagnostic.attention &&
        projectReady &&
        !sessionReadIssue(current, rows.length > 0) &&
        !cachedProjects
    );
}

function nextStep(reading: HostReading, diagnostic: HostDiagnostics) {
    if (reading.idle)
        return reading.host.enabled === false ? "连接后可以查看这台主机上的最新会话。" : "";
    if (reading.listError || reading.current.connected === false)
        return reading.local
            ? "确认本机的 Codex 正在运行，然后点「重新检查」。"
            : "检查这台主机的远程连接，然后点「重新检查」。";
    if (reading.blocked || reading.readonly) return "请检查这台主机的访问权限，再重新检查连接。";
    if (diagnostic.pendingProject) return "返回「全部会话」可以找到项目归属尚未确认的会话。";
    if (diagnostic.attention) return "先点「重新检查」。如果问题仍然存在，可以展开读取详情。";
    return "";
}

function hostHealth(host: HostOption, sources: HealthSources): HealthReport {
    const reading = readHostHealth(host, sources);
    const diagnostic = summarizeDiagnostics(reading);
    const { catalog, current } = reading;
    const { date } = sources;
    const status = primaryHostStatus(reading, diagnostic);
    const cachedProjects = sources.catalog.hostProjects(host.value).some((item) => item.cached);
    return {
        key: host.value,
        label: sources.catalog.hostName(host),
        status:
            catalog?.cached && catalog.capturedAt
                ? `${status} · ${date(catalog.capturedAt)} 的缓存`
                : status,
        advice: nextStep(reading, diagnostic),
        ready: isReady(reading, diagnostic, cachedProjects),
        attention: diagnostic.attention || (!reading.idle && current.connected === false),
        unread:
            !reading.idle &&
            Boolean(
                reading.listError ||
                    reading.projectError ||
                    current.connected === false ||
                    current.scanComplete === false ||
                    catalog?.complete === false,
            ),
        effects: hostEffects(reading, diagnostic, cachedProjects, date),
        diagnostics: diagnostic.diagnostics,
        lastRead: catalog?.capturedAt || current.lastSuccessAt,
        canConnect: host.enabled === false,
        hostId: host.hostId,
    };
}

export function healthReports(
    sources: HealthSources,
    selectedHost: string,
    readError: string | null,
) {
    const { remoteError, remoteCacheErrors, unsupportedRemoteHosts } = sources.snapshot().health;
    const reports = sources.catalog.hostOptions().map((host) => hostHealth(host, sources));
    for (const { hostId, hostLabel, reason } of unsupportedRemoteHosts ?? []) {
        reports.push({
            key: hostId,
            label: hostLabel,
            status: "暂不支持管理",
            advice: reason,
            attention: true,
            effects: [],
            diagnostics: [],
            unsupported: true,
        });
    }
    const global = diagnosticsFrom([
        ["remote", remoteError],
        ["cache", remoteCacheErrors?.length ? JSON.stringify(remoteCacheErrors) : null],
        ["service", readError],
    ]);
    if (global.length)
        reports.push({
            key: "service",
            label: "其他读取问题",
            status: "部分资料未更新",
            advice: "请重新检查连接。仍未恢复时，可展开技术诊断查看原因。",
            attention: true,
            effects: ["已有记录已保留。这里的问题尚未定位到具体主机，请展开诊断核对。"],
            diagnostics: global,
        });
    if (selectedHost !== "all" && !reports.some((report) => report.key === selectedHost))
        reports.unshift({
            key: selectedHost,
            label: sources.selectedHostLabel(),
            status: "暂时无法读取这台主机的会话",
            advice: "在「筛选」中选择其他主机，或返回「全部会话」。",
            effects: ["保留了原来的显示范围，当前没有这台主机的连接信息。"],
            diagnostics: [],
            attention: true,
        });
    return reports;
}
