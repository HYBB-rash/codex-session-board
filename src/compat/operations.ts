import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { compatIssue, compatPrefix } from "../i18n/wire/compat.js";
import { object } from "../object.js";
import { operationMetadata, operationRegistry, type Schema } from "./operation-registry.js";

import { retiredRequest } from "./protocol.js";

export { object };
export type BoardRequest = (path: string, body?: object) => Promise<unknown>;
export const assetsDirectory = join(__dirname, "..", "board-assets");

export type Operation = (typeof operationRegistry)[number];

export function loadOperations(assets = assetsDirectory): Operation[] {
    const registry: unknown = JSON.parse(
        readFileSync(join(assets, "board-operations.json"), "utf8"),
    );
    if (!Array.isArray(registry)) throw new Error(compatIssue.registry);
    if (!isDeepStrictEqual(registry, operationMetadata)) throw new Error(compatIssue.mismatch);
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
    if (operation.action === "Sort" && object<"state">(payload)?.state === "todo")
        throw new Error(retiredRequest);
    if (!matches(operation.schema, payload)) {
        if (operation.action === "SshSetup") throw new Error(compatIssue.connect);
        throw new Error(compatPrefix.arguments + operation.tool);
    }
    return operation.method === "POST" ? (payload as object) : undefined;
}
