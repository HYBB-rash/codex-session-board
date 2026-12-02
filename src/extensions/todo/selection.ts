import { isRecord } from "../../runtime/registry.js";
import type { DesktopConnection, HostConnection } from "../desktop/connection.js";
import type { TodoSelection } from "./types.js";

export type { TodoSelection } from "./types.js";

export interface TodoRunModel {
    id: string;
    name: string;
    speeds: { id: string; name: string }[];
    efforts: string[] | null;
    defaultServiceTier: string | null;
}

export interface TodoRunOptions {
    models: TodoRunModel[];
    defaults: TodoSelection;
    warning: string | null;
}

interface ReceiptLimits {
    missing: boolean;
    unavailable: Set<string>;
}

const receiptLimits = new WeakMap<DesktopConnection, Map<string, ReceiptLimits>>();

function capabilityKey(connection: HostConnection, accountScope: string) {
    return JSON.stringify([accountScope, connection.hostId, connection.epoch]);
}

export function rememberUnverifiedSpeed(
    desktop: DesktopConnection,
    connection: HostConnection,
    accountScope: string,
    model: string | null,
    requested: string,
    missing: boolean,
) {
    const hosts = receiptLimits.get(desktop) ?? new Map<string, ReceiptLimits>();
    const key = capabilityKey(connection, accountScope);
    const limits = hosts.get(key) ?? { missing: false, unavailable: new Set<string>() };
    limits.missing ||= missing;
    if (model) limits.unavailable.add(JSON.stringify([model, requested]));
    hosts.set(key, limits);
    receiptLimits.set(desktop, hosts);
}

const speedNames = new Map([
    ["default", "标准"],
    ["priority", "快速"],
    ["fast", "快速"],
    ["ultrafast", "超快"],
]);
export const todoSpeedName = (id: string) => speedNames.get(id) ?? id;

const name = (value: unknown) => (typeof value === "string" && value ? value : null);

interface SpeedPolicy {
    fast: boolean;
    ultrafast: boolean;
}

function speedPolicy(reply: unknown): SpeedPolicy | null {
    if (!isRecord(reply)) return null;
    const { supportsIndependentSpeedModes: independent, requirements } = reply;
    if (independent != null && typeof independent !== "boolean") return null;
    if (requirements !== null && !isRecord(requirements)) return null;
    const { featureRequirements: flags } = requirements ?? {};
    if (flags != null && !isRecord(flags)) return null;
    if (flags && !Object.values(flags).every((flag) => typeof flag === "boolean")) return null;
    const { fast_mode, ultrafast_mode } = flags ?? {};
    const fast = fast_mode !== false;
    return { fast, ultrafast: (independent === true || fast) && ultrafast_mode !== false };
}

function speedKind(id: string, title: unknown) {
    const label = name(title)?.trim().toLowerCase();
    if (id === "ultrafast" || label === "ultrafast") return "ultrafast";
    if (id === "priority" || id === "fast" || label === "fast") return "fast";
    return null;
}

function availableSpeeds(raw: unknown, policy: SpeedPolicy | null) {
    const speeds: TodoRunModel["speeds"] = [];
    if (!Array.isArray(raw) || !policy) return speeds;
    if (policy.fast) speeds.push({ id: "default", name: "标准" });
    for (const { id, name: title } of raw.filter(isRecord)) {
        if (typeof id !== "string" || !id || id === "default") continue;
        const kind = speedKind(id, title);
        if (kind && policy[kind]) speeds.push({ id, name: todoSpeedName(kind) });
    }
    return speeds;
}

interface CatalogModel extends TodoRunModel {
    isDefault: boolean;
}

function catalogModel(row: Record<string, unknown>, policy: SpeedPolicy | null): CatalogModel {
    const {
        model,
        displayName,
        supportedReasoningEfforts: efforts,
        serviceTiers,
        defaultServiceTier,
        isDefault,
    } = row;
    if (typeof model !== "string" || !model) throw new Error("目标主机的模型信息无效");
    return {
        id: model,
        name: name(displayName) ?? model,
        speeds: availableSpeeds(serviceTiers, policy),
        efforts: Array.isArray(efforts)
            ? efforts
                  .filter(isRecord)
                  .flatMap(({ reasoningEffort }) =>
                      typeof reasoningEffort === "string" ? [reasoningEffort] : [],
                  )
            : null,
        defaultServiceTier: name(defaultServiceTier),
        isDefault: isDefault === true,
    };
}

async function readCatalog(desktop: DesktopConnection, connection: HostConnection) {
    const rows: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
        const page = await desktop.request(connection, "model/list", {
            cursor,
            limit: 100,
            includeHidden: false,
        });
        const { data, nextCursor } = isRecord(page) ? page : {};
        if (!Array.isArray(data) || !data.every(isRecord))
            throw new Error("目标主机的模型目录无效");
        const visible = data.filter(({ hidden }) => hidden !== true);
        if (visible.some(({ model }) => !name(model))) throw new Error("目标主机的模型信息无效");
        rows.push(...visible);
        if (nextCursor === null) break;
        const next = name(nextCursor);
        if (!next || seen.has(next)) throw new Error("目标主机的模型目录不完整");
        seen.add(next);
        cursor = next;
    } while (cursor);
    return rows;
}

export function selectedRunModel(options: TodoRunOptions, model: string | null) {
    return options.models.find(({ id }) => id === (model ?? options.defaults.model));
}

export function selectionIssue(
    options: TodoRunOptions,
    selection: TodoSelection,
    effort: string | null,
) {
    const model = selectedRunModel(options, selection.model);
    if (!model && selection.model)
        return `模型 ${selection.model} 当前不可用，请改选模型或跟随主机`;
    if (selection.serviceTier && !model?.speeds.some(({ id }) => id === selection.serviceTier))
        return `目标主机无法核对所选速度${todoSpeedName(selection.serviceTier)}，请改选速度或跟随主机`;
    if (effort && !model?.efforts?.includes(effort))
        return `此模型无法使用已选推理强度 ${effort}，请换用兼容模型或在编辑器调整强度`;
    return null;
}

function optionWarning(
    missingCatalog: boolean,
    missingReceipt: boolean,
    missingPolicy: boolean,
    missingConfig: boolean,
) {
    if (missingCatalog) return "模型目录不可用，可跟随主机或重连后重试";
    if (missingReceipt) return "此主机无法核对速度，请跟随主机或升级宿主";
    if (missingPolicy) return "无法读取主机速度策略，请跟随主机或重连后重试";
    if (missingConfig) return "无法读取目录默认值，运行时由主机决定";
    return null;
}

export async function readTodoRunOptions(
    desktop: DesktopConnection,
    connection: HostConnection,
    cwd: string,
    accountScope = "",
): Promise<TodoRunOptions> {
    const [rows, requirements, reply] = await Promise.all([
        readCatalog(desktop, connection).catch(() => null),
        desktop.request(connection, "configRequirements/read", {}).catch(() => null),
        desktop.request(connection, "config/read", { cwd, includeLayers: false }).catch(() => null),
    ]);
    desktop.assertCurrent(connection);
    const policy = speedPolicy(requirements);
    const { config: rawConfig } = isRecord(reply) ? reply : {};
    const config = isRecord(rawConfig) ? rawConfig : null;
    const { model: configured, service_tier } = config ?? {};
    const limits = receiptLimits.get(desktop)?.get(capabilityKey(connection, accountScope));
    const models = rows?.map((row) => catalogModel(row, limits?.missing ? null : policy)) ?? [];
    if (limits)
        for (const entry of models) {
            entry.speeds = entry.speeds.filter(
                ({ id }) => !limits.unavailable.has(JSON.stringify([entry.id, id])),
            );
        }
    const model = config
        ? (name(configured) ?? models.find((entry) => entry.isDefault)?.id ?? null)
        : null;
    const defaults = { model, serviceTier: name(service_tier) };
    const current = selectedRunModel({ models, defaults, warning: null }, model);
    const tier = defaults.serviceTier ?? current?.defaultServiceTier;
    defaults.serviceTier = current?.speeds.find(({ id }) => id === tier)?.id ?? null;
    const warning = optionWarning(!rows, limits?.missing === true, !policy, !config);
    return { models, defaults, warning };
}
