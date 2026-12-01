import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { operationMetadata, operationRegistry, type Schema } from "./operation-registry.js";

export type BoardRequest = (path: string, body?: object) => Promise<unknown>;
export const assetsDirectory = join(__dirname, "..", "board-assets");

type Value<Key extends string = never> = Record<string, unknown> & Partial<Record<Key, unknown>>;
export type Operation = (typeof operationRegistry)[number];

export function object<Key extends string = never>(value: unknown): Value<Key> | null {
    return value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as Value<Key>)
        : null;
}

export function loadOperations(assets = assetsDirectory): Operation[] {
    const registry: unknown = JSON.parse(
        readFileSync(join(assets, "board-operations.json"), "utf8"),
    );
    if (!Array.isArray(registry)) throw new Error("看板操作登记格式无效");
    if (!isDeepStrictEqual(registry, operationMetadata))
        throw new Error("看板操作登记与运行时定义不一致");
    return operationRegistry.map((operation) => ({ ...operation }));
}

function matchType(value: unknown, type: string): boolean {
    if (type === "integer") return Number.isSafeInteger(value);
    if (type === "object") return object(value) !== null;
    if (type === "null") return value === null;
    return typeof value === type;
}

function matches(schema: Schema, value: unknown): boolean {
    if (![schema.type].flat().some((type) => matchType(value, type))) return false;
    if (schema.enum && !schema.enum.includes(value)) return false;
    if (schema.const !== undefined && schema.const !== value) return false;
    if (
        typeof value === "string" &&
        schema.maxLength !== undefined &&
        [...value].length > schema.maxLength
    )
        return false;
    if (typeof value === "number" && schema.minimum !== undefined && value < schema.minimum)
        return false;
    const record = object(value);
    if (!record) return true;
    if (schema.required?.some((key) => !Object.hasOwn(record, key))) return false;
    return Object.entries(record).every(([key, item]) => {
        const child =
            schema.properties && Object.hasOwn(schema.properties, key)
                ? schema.properties[key]
                : undefined;
        return child ? matches(child, item) : schema.additionalProperties !== false;
    });
}

export function argumentsFor(operation: Operation, payload: unknown): object | undefined {
    if (!matches(operation.schema, payload)) throw new Error(`看板参数无效 ${operation.tool}`);
    return operation.method === "POST" ? (payload as object) : undefined;
}
