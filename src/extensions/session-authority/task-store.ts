import { readCardRecord } from "../../migration/session-placement.js";
import { sameJsonValue } from "../../object.js";
import { emptyRecord, isExecutionPhase } from "../activity.js";
import type {
    DesktopConnection,
    HostConnection,
    HostId,
    SidebarContext,
} from "../desktop/connection.js";
import { ledgerPath } from "../desktop/host-path.js";
import {
    encodeCardId,
    hostId,
    isSshHost,
    isThreadId,
    isUuid,
    localHostId,
    type ThreadId,
    uuidPattern,
} from "../desktop/identity.js";
import { sha256Hex } from "../encoding.js";
import { decideHostWrite, type HostLifecycleWrite, sameLifecycle } from "../lifecycle.js";
import type { CardRevision } from "../placement.js";
import type { CardRecord } from "../records.js";
import type { SessionIntent } from "../session-intent.js";
import { openWindowsLedger } from "./windows-ledger.js";

const revisionName = /^([0-9a-f-]{36})\.(\d+)\.json$/;
const claimName = /^([0-9a-f-]{36})\.(\d+)\.archive$/;
const settledClaimSuffix = ".settled";
const ensurePrivateDirectory =
    'umask 077; if [ ! -e "$1" ]; then /bin/mkdir -m 700 "$1" || [ -d "$1" ] || exit; fi; ' +
    '[ ! -L "$1" ] && [ -d "$1" ] && [ -O "$1" ] && /bin/chmod 700 "$1"';
const ledgerIdentityChangedExit = 73;
const publishOwnedFile =
    'actual=$(/bin/cat ./identity && printf .) && [ "$actual" = "$1." ] || ' +
    `exit ${ledgerIdentityChangedExit}; ` +
    '/bin/ln "./$2" "./$3"';

const conflictName = "TaskConflict";

function taskConflict(message = "任务已在另一端更新，请刷新后再保存") {
    return Object.assign(new Error(message), {
        name: conflictName,
    });
}

export function isTaskConflict(error: unknown) {
    return error instanceof Error && error.name === conflictName;
}

interface HostStoreDirectory {
    connection: HostConnection;
    directory: string;
    windows?: Awaited<ReturnType<typeof openWindowsLedger>>;
    id?: string;
}

export interface HostStoreTarget extends HostStoreDirectory {
    id: string;
    scope: string;
}

interface Target extends HostStoreTarget {
    watchId: string;
}

export interface SessionEdit extends CardRevision {
    id: string;
    intent: SessionIntent;
    note?: string;
    deferReason?: string;
}

export interface HostEditOperation {
    readonly source: "codex";
    readonly intent: SessionIntent;
    readonly note?: string;
    readonly deferReason?: string;
    readonly scope: string;
    readonly ledger: string;
    readonly thread: ThreadId;
    readonly version: number;
    readonly id: string;
}

function operationUuid(hash: string) {
    return [
        hash.slice(0, 8),
        hash.slice(8, 12),
        `8${hash.slice(13, 16)}`,
        `8${hash.slice(17, 20)}`,
        hash.slice(20, 32),
    ].join("-");
}

export async function localEditOperation(
    target: HostStoreTarget,
    edit: SessionEdit,
): Promise<HostEditOperation> {
    if (target.connection.hostId !== localHostId || !isThreadId(edit.id))
        throw new Error("本机会话或任务版本无效");
    return hostEditOperation(target, edit, edit.id);
}

export async function hostEditOperation(
    target: HostStoreTarget,
    edit: SessionEdit,
    thread: ThreadId,
): Promise<HostEditOperation> {
    const route = target.connection.hostId;
    const version = edit.version + 1;
    if (
        (route !== localHostId && !isSshHost(route)) ||
        edit.id !== encodeCardId(route, thread) ||
        !validRevision(thread, version)
    )
        throw new Error("宿主会话或任务版本无效");
    const { scope, id: ledger } = target;
    const source = "codex";
    const hash = await sha256Hex(
        JSON.stringify([
            source,
            scope,
            route,
            ledger,
            thread,
            edit.version,
            edit.inputVersion,
            edit.sectionVersion,
            edit.intent,
            edit.note,
            edit.deferReason,
        ]),
    );
    return {
        source,
        scope,
        ledger,
        thread,
        version,
        id: operationUuid(hash),
        intent: edit.intent,
        ...(edit.note !== undefined && { note: edit.note.trim() }),
        ...((edit.intent === "edit-defer-reason" || edit.deferReason?.trim()) && {
            deferReason: edit.deferReason?.trim() ?? "",
        }),
    };
}

function requireOperation(
    current: Target,
    operation: HostEditOperation,
    thread: string = operation.thread,
    version = operation.version,
) {
    if (
        operation.source !== "codex" ||
        operation.scope !== current.scope ||
        operation.ledger !== current.id ||
        operation.thread !== thread ||
        operation.version !== version ||
        !validRevision(operation.thread, operation.version) ||
        !isUuid(operation.id)
    )
        throw taskConflict("目标主机账本归属或操作标识不符，请重新核对");
}

function requireEditResult(edit: HostEditOperation, record: CardRecord) {
    if (
        (edit.note !== undefined && edit.note !== record.note) ||
        (edit.intent === "defer" && record.decision !== "defer") ||
        (edit.intent === "resume-automatic" &&
            (!record.execution ||
                record.execution.key !== record.phaseKey ||
                record.decision ||
                record.manual ||
                record.deferred ||
                record.legacyPlacement === "deferred")) ||
        (edit.deferReason !== undefined && edit.deferReason !== (record.deferred?.reason ?? ""))
    )
        throw taskConflict("同版本的宿主任务读回与原操作不符，请重新核对");
}

interface Revision {
    record?: CardRecord;
    session?: CardRecord;
    schemaVersion?: 2;
    operation: string;
    confirmedAt: number;
}

export interface ArchiveClaim {
    sequence: number;
    name: string;
    settled: boolean;
}

function validRevision(id: string, version: number) {
    return uuidPattern.test(id) && Number.isSafeInteger(version) && version >= 1;
}

function storeIdentity(id: string): string {
    if (!uuidPattern.test(id)) throw new Error("目标主机的任务存储标识无效");
    return id;
}

export function journalFileName(key: string, version: number) {
    return `${key}.${version}.json`;
}

function journalHeads(fileNames: Iterable<string>, kind: "revision" | "claim", prefix = "") {
    const heads = new Map<string, { name: string; sequence: number }>();
    const pattern = kind === "revision" ? revisionName : claimName;
    for (const name of fileNames) {
        if (!name.startsWith(prefix)) continue;
        const [, id, digits] = pattern.exec(name.slice(prefix.length)) ?? [];
        const sequence = Number(digits);
        if (
            !id ||
            (kind === "revision" ? !validRevision(id, sequence) : !Number.isSafeInteger(sequence))
        )
            continue;
        if (sequence > (heads.get(id)?.sequence ?? -1)) heads.set(id, { name, sequence });
    }
    return heads;
}

export function journalVersions(fileNames: Iterable<string>, prefix = "") {
    return journalHeads(fileNames, "revision", prefix);
}

export function cacheHostTarget<Current>(
    open: (connection: HostConnection, scope: string, owner: SidebarContext) => Promise<Current>,
    release?: (connection: HostConnection, target: Current) => Promise<unknown>,
) {
    const targets = new Map<
        HostId,
        { epoch: HostConnection["epoch"]; scope: string; ready: Promise<Current> }
    >();
    return (connection: HostConnection, scope: string, owner: SidebarContext) => {
        const { hostId, epoch } = connection;
        const previous = targets.get(hostId);
        if (previous?.epoch === epoch) {
            if (previous.scope === scope) return previous.ready;
            if (release)
                void previous.ready
                    .then((target) => release(connection, target))
                    .catch(() => undefined);
        }
        const ready = open(connection, scope, owner).catch((error: unknown) => {
            if (targets.get(hostId)?.ready === ready) targets.delete(hostId);
            throw error;
        });
        targets.set(hostId, { epoch, scope, ready });
        return ready;
    };
}

function parseRevision(
    value: Partial<Revision> | null,
    version: number,
    target: HostStoreTarget,
    thread: string,
) {
    const record =
        value?.schemaVersion === 2 && value.record === undefined
            ? value.session
            : value?.schemaVersion === undefined && value?.session === undefined
              ? value?.record
              : undefined;
    if (
        !record ||
        record.version !== version ||
        typeof record.note !== "string" ||
        !Number.isSafeInteger(record.inputVersion) ||
        record.inputVersion < 0 ||
        (record.execution !== undefined && !isExecutionPhase(record.execution)) ||
        (record.decision !== undefined && record.decision !== "defer") ||
        (record.deferred && typeof record.deferred.reason !== "string") ||
        !isUuid(value?.operation) ||
        typeof value.confirmedAt !== "number" ||
        !Number.isFinite(value.confirmedAt)
    )
        throw new Error("目标主机的任务记录无效");
    const source = record.execution?.observedOn;
    if (
        source !== undefined &&
        (!source ||
            source.thread !== thread ||
            source.scope !== target.scope ||
            source.ledger !== target.id ||
            typeof source.route !== "string" ||
            !hostId(source.route) ||
            !isUuid(source.epoch) ||
            !isUuid(source.visit))
    )
        throw new Error("执行证据与会话身份、账号或宿主账本不符");
    return { record: readCardRecord(record), operation: value.operation };
}

export type HostStoreNamespace = "enhancer-tasks-v2" | "enhancer-priorities-v2";

export function createHostStore<Stored, Observed>(
    desktop: DesktopConnection,
    namespace: HostStoreNamespace,
    decode: (value: Stored, version: number, target: HostStoreTarget, key: string) => Observed,
) {
    if (namespace !== "enhancer-tasks-v2" && namespace !== "enhancer-priorities-v2")
        throw new Error("目标主机账本名称无效");
    const files = desktop.taskFiles;

    async function fileNames({ connection, directory, windows }: HostStoreDirectory) {
        if (windows) await windows.inspect();
        return (await files.list(connection, directory)).flatMap(({ fileName, isFile }) =>
            isFile ? [fileName] : [],
        );
    }

    function read({ connection, directory }: HostStoreDirectory, name: string, binary = false) {
        return (binary ? files.readBase64 : files.read)(connection, ledgerPath(directory, name));
    }

    async function revision(
        target: HostStoreTarget,
        key: string,
        version: number,
        body?: Stored,
        beforeCommit?: () => void,
    ) {
        const name = journalFileName(key, version);
        const data =
            body === undefined
                ? read(target, name)
                : publish(target, name, JSON.stringify(body), false, beforeCommit);
        return decode(JSON.parse(await data) as Stored, version, target, key);
    }

    async function publish(
        target: HostStoreDirectory,
        name: string,
        data: string,
        binary = false,
        beforeCommit?: () => void,
    ) {
        if (target.windows) {
            if (binary || target.id !== target.windows.id) throw taskConflict();
            return target.windows.publish(name, data, beforeCommit);
        }
        if (!target.directory.startsWith("/")) throw new Error("Windows 账本没有有效的权限回执");
        return publishPosix(target, name, data, binary, beforeCommit);
    }

    async function publishPosix(
        target: HostStoreDirectory,
        name: string,
        data: string,
        binary: boolean,
        beforeCommit?: () => void,
    ) {
        const { connection, directory, id } = target;
        const destination = ledgerPath(directory, name);
        const draft = `.draft-${crypto.randomUUID()}`;
        const temporary = ledgerPath(directory, draft);
        const command = id
            ? ["/bin/sh", "-c", publishOwnedFile, "enhancer-ledger-publication", id, draft, name]
            : ["/bin/ln", temporary, destination];
        try {
            await (binary ? files.writeBase64 : files.write)(connection, temporary, data);
            beforeCommit?.();
            const confirm = () => read(target, name, binary);
            let result: Awaited<ReturnType<DesktopConnection["taskCommand"]>>;
            try {
                result = await desktop.taskCommand(connection, directory, command);
            } catch (error) {
                return await confirm().catch(() => {
                    throw error;
                });
            }
            if (id && result.exitCode === ledgerIdentityChangedExit)
                throw taskConflict("目标主机账本归属已变更，请重新连接后核对");
            if (result.exitCode !== 0)
                return await confirm().catch(() => {
                    throw new Error(result.stderr?.trim() || "目标主机未提交任务记录");
                });
            return await confirm();
        } finally {
            await files.remove(connection, temporary).catch(() => undefined);
        }
    }

    async function locate(
        connection: HostConnection,
        scope: string,
        identity: Pick<SidebarContext, "accountId" | "userId">,
    ) {
        if (!/^[0-9a-f]{64}$/.test(scope)) throw new Error("任务账号标识无效");
        const home = await desktop.dataHome(connection, identity);
        return { home, directory: ledgerPath(home, `${namespace}-${scope}`), connection, scope };
    }

    async function open(
        connection: HostConnection,
        scope: string,
        identity: Pick<SidebarContext, "accountId" | "userId">,
    ) {
        const { home, ...target } = await locate(connection, scope, identity);
        if (!home.startsWith("/")) {
            const windows = await openWindowsLedger({
                desktop,
                home,
                connection,
                directory: target.directory,
                owner: identity,
            });
            return { ...target, windows, id: windows.id };
        }
        const result = await desktop.taskCommand(connection, home, [
            "/bin/sh",
            "-c",
            ensurePrivateDirectory,
            "enhancer-task-directory",
            target.directory,
        ]);
        if (result.exitCode !== 0) throw new Error("目标主机无法准备私有任务目录");
        const id = (await fileNames(target)).includes("identity")
            ? await read(target, "identity")
            : await publish(target, "identity", crypto.randomUUID());
        return { ...target, id: storeIdentity(id) };
    }

    async function existingTarget(
        connection: HostConnection,
        scope: string,
        owner: SidebarContext,
    ) {
        const { home: _home, ...target } = await locate(connection, scope, owner);
        if (!target.directory.startsWith("/")) throw new Error("不能通过远程控制认领 Windows 账本");
        return { ...target, id: storeIdentity(await read(target, "identity")) };
    }

    return { open, publish, fileNames, read, revision, existingTarget };
}

export function createTaskStore(desktop: DesktopConnection) {
    const files = desktop.taskFiles;
    const journal = createHostStore(desktop, "enhancer-tasks-v2", parseRevision);

    async function watch(connection: HostConnection, scope: string, identity: SidebarContext) {
        const target = await journal.open(connection, scope, identity);
        const watchId = crypto.randomUUID();
        void files.watch(connection, target.directory, watchId).catch(() => undefined);
        return { ...target, watchId };
    }

    const target = cacheHostTarget(watch, (connection, { watchId }) =>
        files.unwatch(connection, watchId),
    );

    async function verifyIdentity(current: Target, names?: string[]) {
        if (
            (names && !names.includes("identity")) ||
            (await journal.read(current, "identity")) !== current.id
        )
            throw taskConflict("目标主机账本归属已变更，请重新连接后核对");
    }

    async function verifiedNames(current: Target) {
        const names = await journal.fileNames(current);
        await verifyIdentity(current, names);
        return names;
    }

    async function sharesLedger(left: HostStoreTarget, right: HostStoreTarget): Promise<boolean> {
        if (left.windows || right.windows || left.scope !== right.scope || left.id !== right.id)
            return false;
        const token = crypto.randomUUID();
        const name = `.route-${crypto.randomUUID()}`;
        const path = ledgerPath(left.directory, name);
        try {
            await files.write(left.connection, path, token);
            return (
                (await journal.read(right, name)) === token &&
                (await journal.read(right, "identity")) === right.id &&
                (await journal.read(left, "identity")) === left.id
            );
        } catch {
            return false;
        } finally {
            await files.remove(left.connection, path).catch(() => undefined);
        }
    }

    async function heads(current: Target) {
        const names = new Set(await verifiedNames(current));
        const claims = new Map<string, ArchiveClaim>();
        for (const [id, head] of journalHeads(names, "claim"))
            claims.set(id, { ...head, settled: names.has(`${head.name}${settledClaimSuffix}`) });
        return { versions: journalVersions(names), claims };
    }

    async function read(current: Target, thread: string, version: number) {
        if (!validRevision(thread, version)) throw new Error("目标任务版本无效");
        return (await journal.revision(current, thread, version)).record;
    }

    async function readOperation(
        current: Target,
        operation: HostEditOperation,
        confirmed?: CardRecord,
    ) {
        requireOperation(current, operation);
        const { thread, version } = operation;
        const head = journalVersions(await verifiedNames(current)).get(thread)?.sequence ?? 0;
        if (head === version - 1) return;
        if (head < version) throw taskConflict();
        const saved = await journal.revision(current, thread, version);
        if (saved.operation !== operation.id)
            throw taskConflict("卡片位置或输入已更新，请刷新后重新确认");
        const record = head === version ? saved.record : await read(current, thread, head);
        await verifyIdentity(current);
        if (confirmed?.version === record.version && !sameJsonValue(record, confirmed))
            throw taskConflict("同版本的宿主任务读回已变更，请重新核对");
        requireEditResult(operation, saved.record);
        return { committed: saved.record, latest: record };
    }

    async function verify(current: Target, thread: string, previous?: CardRecord) {
        const versions = journalVersions(await verifiedNames(current));
        const head = versions.get(thread)?.sequence ?? 0;
        if (head !== (previous?.version ?? 0)) throw taskConflict();
        if (head && !sameJsonValue(await read(current, thread, head), previous))
            throw taskConflict();
    }

    async function confirmRecord(current: Target, expected: CardRecord, actual: CardRecord) {
        await verifyIdentity(current);
        if (!sameJsonValue(actual, expected))
            throw taskConflict("同版本的宿主任务读回已变更，请重新核对");
    }

    function verifyObservation(current: Target, thread: string, change?: HostLifecycleWrite) {
        const phase =
            change?.kind === "observe"
                ? change.phase
                : change?.kind === "intent"
                  ? change.evidence
                  : undefined;
        if (typeof phase !== "object") return;
        const source = phase.observedOn;
        if (
            !source ||
            source.thread !== thread ||
            source.scope !== current.scope ||
            source.ledger !== current.id ||
            !isUuid(source.visit) ||
            source.route !== current.connection.hostId ||
            source.epoch !== current.connection.epoch
        )
            throw new Error("本轮执行证据与当前会话或连接不符");
    }

    function validateWrite(
        current: Target,
        thread: string,
        record: CardRecord,
        previous?: CardRecord,
        lifecycle?: HostLifecycleWrite,
        edit?: HostEditOperation,
    ) {
        const { version } = record;
        if (!validRevision(thread, version)) throw new Error("目标任务版本无效");
        verifyObservation(current, thread, lifecycle);
        const projected = decideHostWrite(previous ?? emptyRecord, lifecycle);
        if (
            Object.hasOwn(record, "state") ||
            Object.hasOwn(record, "title") ||
            !sameLifecycle(projected, record)
        )
            throw new Error("无效的会话生命周期提交");
        if (
            edit?.intent === "edit-defer-reason" &&
            !sameJsonValue({ ...projected, version }, record)
        )
            throw taskConflict("搁置原因不能覆盖其他会话信息");
        if (version !== (previous?.version ?? 0) + 1) throw taskConflict();
        if (edit) {
            requireOperation(current, edit, thread, version);
            requireEditResult(edit, record);
        }
    }

    async function write(
        current: Target,
        thread: string,
        record: CardRecord,
        previous?: CardRecord,
        lifecycle?: HostLifecycleWrite,
        beforeCommit?: () => void,
        edit?: HostEditOperation,
    ) {
        validateWrite(current, thread, record, previous, lifecycle, edit);
        const { version } = record;
        await verify(current, thread, previous);
        const operation = edit?.id ?? crypto.randomUUID();
        const body: Revision = {
            ...(record.execution ? { schemaVersion: 2, session: record } : { record }),
            operation,
            confirmedAt: Date.now() / 1000,
        };
        const observed = await journal.revision(current, thread, version, body, beforeCommit);
        if (observed.operation !== operation) throw taskConflict();
        await confirmRecord(current, record, observed.record);
        return observed.record;
    }

    async function archiveClaim(current: Target, threadId: string, beforeCommit?: () => void) {
        if (!uuidPattern.test(threadId)) throw new Error("归档任务标识无效");
        const previous = (await heads(current)).claims.get(threadId);
        if (previous && !previous.settled)
            throw new Error("其他设备已提交归档意图，请核对实际结果");
        const operation = crypto.randomUUID();
        const sequence = (previous?.sequence ?? -1) + 1;
        const name = `${threadId}.${sequence}.archive`;
        if ((await journal.publish(current, name, operation, false, beforeCommit)) !== operation)
            throw new Error("其他设备已提交归档意图，请核对实际结果");
        return { sequence, name, settled: false };
    }

    async function settleArchiveClaim(current: Target, claim: ArchiveClaim) {
        if (claim.settled) return;
        await verifiedNames(current);
        await journal.publish(current, `${claim.name}${settledClaimSuffix}`, "settled");
        claim.settled = true;
    }

    return {
        target,
        heads,
        read,
        readOperation,
        verify,
        write,
        archiveClaim,
        settleArchiveClaim,
        sharesLedger,
        existingTarget: journal.existingTarget,
    };
}
