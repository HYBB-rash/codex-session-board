import { randomUUID } from "node:crypto";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { errorText } from "../../../error-text.js";
import { isCloudProjectId } from "../../../extensions/cloud-directory.js";
import { isCloudRateLimited } from "../../../extensions/cloud-rate-limit.js";
import type {
    HistoryBatch,
    HistoryPageRequest,
} from "../../../extensions/desktop/cloud-history.js";
import { isThreadId, type ThreadId } from "../../../extensions/desktop/identity.js";
import { allowErrno, atomicWrite, withRecordLock } from "../../../installer/system-files.js";
import type { cloudCatalogueStore } from "./cloud-catalog-store.js";
import { cloudWriteOwner, cloudWriterActive } from "./cloud-write-owner.js";
import { runBoardStorageWrite } from "./storage-worker.js";

interface Access {
    current(): void;
    read(page: HistoryPageRequest, run: string): Promise<HistoryBatch>;
    stop(run: string): void;
    merged?(page: HistoryPageRequest, batch: HistoryBatch): void;
}
interface Checkpoint {
    run: string;
    writer?: ReturnType<typeof cloudWriteOwner>;
    page: HistoryPageRequest | null;
    projects: string[];
    cursors: string[];
    ids: ThreadId[];
    requests: number;
    skipped: number;
    overlap: boolean;
    message: string;
}
function validPosition(page: HistoryPageRequest | null) {
    if (page === null) return true;
    if (page.kind === "history")
        return (
            Number.isSafeInteger(page.offset) &&
            page.offset >= 0 &&
            typeof page.archived === "boolean"
        );
    if (
        page.cursor !== null &&
        (typeof page.cursor !== "string" || !page.cursor || page.cursor.length > 4096)
    )
        return false;
    return (
        page.kind === "projects" || (page.kind === "project" && isCloudProjectId(page.projectId))
    );
}
const damaged = "同步进度损坏，请从头同步";
function load(file: string): Checkpoint | undefined | null {
    const data = allowErrno(() => readFileSync(file, "utf8"), "ENOENT");
    if (!data) return;
    try {
        const value: Checkpoint = JSON.parse(data.value);
        return validCheckpoint(value) ? value : null;
    } catch {
        return null;
    }
}
function validCheckpoint(value: Checkpoint) {
    if (
        typeof value.run !== "string" ||
        typeof value.message !== "string" ||
        typeof value.overlap !== "boolean" ||
        !Number.isSafeInteger(value.skipped)
    )
        return false;
    if (
        !validPosition(value.page) ||
        !Array.isArray(value.ids) ||
        !value.ids.every(isThreadId) ||
        !value.projects.every(isCloudProjectId) ||
        !Array.isArray(value.cursors) ||
        !value.cursors.every((cursor) => typeof cursor === "string") ||
        !Number.isSafeInteger(value.requests)
    )
        return false;
    return true;
}
function replace(file: string, expected: string | undefined, next: Checkpoint) {
    return runBoardStorageWrite([__filename], [file, expected, next], () =>
        withRecordLock(file, () => {
            const previous = load(file);
            if (
                previous?.run !== expected ||
                (previous?.run !== next.run && cloudWriterActive(previous?.writer))
            )
                throw new Error("另一窗口正在同步目录");
            if (previous === null) copyFileSync(file, `${file}.damaged-${randomUUID()}`);
            atomicWrite(file, next);
            return true;
        }),
    );
}
function nextPage(
    state: Checkpoint,
    page: HistoryPageRequest,
    { next, projects }: HistoryBatch,
): HistoryPageRequest | null {
    if (page.kind === "history") {
        if (next === null)
            return page.archived
                ? { kind: "projects", cursor: null }
                : { kind: "history", archived: true, offset: 0 };
        if (typeof next !== "number" || !Number.isSafeInteger(next) || next <= page.offset)
            throw Error("目录分页未推进");
        return { ...page, offset: next };
    }
    if (page.kind === "projects")
        state.projects = [...new Set([...state.projects, ...projects.map((p) => p.id)])];
    if (next !== null) {
        if (typeof next !== "string" || !next || state.cursors.includes(next))
            throw Error("项目游标重复，请重新同步");
        state.cursors.push(next);
        return { ...page, cursor: next };
    }
    state.cursors = [];
    const projectId = state.projects.shift();
    return projectId ? { kind: "project", projectId, cursor: null } : null;
}
function stage(page: HistoryPageRequest) {
    if (page.kind === "history") return page.archived ? "归档会话" : "活动会话";
    return page.kind === "projects" ? "项目目录" : "项目会话";
}
function report(state: Checkpoint) {
    const running = cloudWriterActive(state.writer);
    const status = running
        ? ("running" as const)
        : state.page
          ? ("paused" as const)
          : ("read" as const);
    return {
        state: status,
        count: state.ids.length,
        requests: state.requests,
        message: running && state.page ? stage(state.page) : state.message || "上次同步中断",
    };
}
function begin(previous?: Checkpoint): Checkpoint {
    const base = previous?.page
        ? previous
        : {
              page: { kind: "history", archived: false, offset: 0 } as const,
              ids: [],
              projects: [],
              cursors: [],
              requests: 0,
              skipped: 0,
              overlap: false,
          };
    return { ...base, run: randomUUID(), writer: cloudWriteOwner(), message: "" };
}
function updateCount(state: Checkpoint, page: HistoryPageRequest, batch: HistoryBatch) {
    const ids = new Set(state.ids);
    for (const row of batch.rows) {
        if (page.kind === "history" && ids.has(row.id)) state.overlap = true;
        ids.add(row.id);
    }
    for (const id of batch.withdrawn ?? []) ids.delete(id);
    state.ids = [...ids];
    state.skipped += batch.skipped + batch.conflicts.length;
}
function summary(state: Checkpoint) {
    return [
        "活动、归档及项目目录已读至末页",
        state.overlap && "分页有重叠，可能遗漏",
        state.skipped && `跳过 ${state.skipped} 条`,
        "云端覆盖范围未核实",
    ]
        .filter(Boolean)
        .join("，");
}
function failure(error: unknown) {
    if (isCloudRateLimited(error)) return "客户端限流，请稍后继续同步";
    const text = errorText(error);
    return /游标|目录|分页|切换|已变更|离线|停止|工作区|归属|冲突/.test(text)
        ? text.slice(0, 80)
        : "读取失败或超时，可继续同步";
}
export function createHistorySync(
    directory: string,
    catalogue: ReturnType<typeof cloudCatalogueStore>,
) {
    const active = new Map<string, () => void>();
    function path(scope: string) {
        if (!/^[a-f0-9]{64}$/.test(scope)) throw Error("工作区无效");
        return join(directory, "history-sync", `${scope}.json`);
    }
    function mergeBatch(scope: string, batch: HistoryBatch, checkedAt: number) {
        catalogue.merge(
            scope,
            {
                checkedAt,
                conversations: batch.rows,
                projects: batch.projects,
                conflicts: batch.conflicts,
                ...(batch.withdrawn && { withdrawn: batch.withdrawn }),
            },
            true,
        );
    }
    function run(scope: string, mode: "start" | "resume", access: Access) {
        access.current();
        const file = path(scope);
        const previous = load(file);
        if (previous === null && mode === "resume") throw Error(damaged);
        const state = begin(mode === "resume" ? (previous ?? undefined) : undefined);
        replace(file, previous?.run, state);
        let stopped = false;
        active.set(scope, () => {
            stopped = true;
            access.stop(state.run);
        });
        const check = () => {
            if (stopped) throw Error("已停止，可继续同步");
            access.current();
        };
        return consume();
        async function consume() {
            let pages = 0;
            try {
                while (state.page) {
                    if (++pages > 1000) throw Error("目录本批读取已达上限，可继续同步");
                    check();
                    const page = state.page;
                    const checkedAt = Date.now();
                    state.requests++;
                    const batch = await access.read(page, state.run);
                    check();
                    const pending = {
                        ...state,
                        projects: [...state.projects],
                        cursors: [...state.cursors],
                    };
                    const next = nextPage(pending, page, batch);
                    mergeBatch(scope, batch, checkedAt);
                    state.projects = pending.projects;
                    state.cursors = pending.cursors;
                    updateCount(state, page, batch);
                    state.page = next;
                    replace(file, state.run, state);
                    access.merged?.(page, batch);
                }
                state.message = summary(state);
            } catch (error) {
                state.message = stopped ? "已停止，可继续同步" : failure(error);
            } finally {
                active.delete(scope);
                delete state.writer;
                replace(file, state.run, state);
            }
        }
    }
    return {
        run,
        stop(scope: string) {
            active.get(scope)?.();
        },
        progress(scope: string) {
            const state = load(path(scope));
            if (state === null)
                return { state: "paused" as const, count: 0, requests: 0, message: damaged };
            return state && report(state);
        },
    };
}
if (require.main === module) {
    const [file, expected, next] = JSON.parse(readFileSync(0, "utf8")) as [
        string,
        string | null,
        Checkpoint,
    ];
    process.stdout.write(JSON.stringify(replace(file, expected ?? undefined, next)));
}
