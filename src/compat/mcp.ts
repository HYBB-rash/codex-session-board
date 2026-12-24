import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { errorText } from "../error-text.js";
import { mcpText, operationTitle } from "../i18n/mcp.js";
import { isHostUnavailableError, offlineSnapshot } from "./board-availability.js";
import { privateResultField } from "./mcp-result.js";
import {
    argumentsFor,
    assetsDirectory,
    type BoardRequest,
    loadOperations,
    type Operation,
    object,
} from "./operations.js";

import { publicResult, retiredRequest } from "./protocol.js";

export const resourceUri = "ui://session-board/index.html";
const mimeType = "text/html;profile=mcp-app";
const publisher = "board_view";
const legacyHidden = new Set([
    "NewReset",
    "Connect",
    "ProjectAssign",
    "SshSetup",
    "ProjectCatalog",
    "ProjectRemovePreview",
    "ProjectSubmit",
]);

interface McpOptions {
    request: BoardRequest;
    version: string;
    legacy?: boolean;
    assetsDir?: string;
}

type McpParameters = Partial<Record<"protocolVersion" | "uri" | "name" | "arguments", unknown>>;

function toolDescriptions(operations: Operation[], icon: string) {
    const icons = [{ src: `data:image/svg+xml;base64,${icon}`, mimeType: "image/svg+xml" }];
    return [
        {
            name: publisher,
            title: mcpText("board"),
            description: mcpText("description"),
            icons,
            inputSchema: { type: "object", additionalProperties: false },
            annotations: { readOnlyHint: true },
            _meta: { ui: { resourceUri, visibility: ["app", "model"] } },
        },
        ...operations.map(({ action, tool, readOnly, schema }) => ({
            name: tool,
            title: operationTitle(action),
            description: operationTitle(action),
            inputSchema: schema,
            icons,
            annotations: {
                readOnlyHint: readOnly,
                destructiveHint: ["Archive", "PluginUpdateStart", "ProjectSubmit"].includes(action),
                openWorldHint: action === "PluginUpdateStart",
            },
            _meta: { ui: { visibility: ["app"] } },
        })),
    ];
}

function text(value: string | undefined) {
    return [{ type: "text", text: value }];
}

function toolResult(value: unknown) {
    return { content: text(JSON.stringify(value)), structuredContent: value };
}

async function callTool(operations: Operation[], options: McpOptions, parameters: McpParameters) {
    const operation = operations.find(({ tool }) => parameters.name === tool);
    try {
        if (parameters.name === publisher) return toolResult({ ready: true });
        if (typeof parameters.name === "string" && parameters.name.startsWith("board_todo_"))
            throw new Error(retiredRequest);
        if (!operation) throw new Error(mcpText("missingTool"));
        const payload = argumentsFor(operation, parameters.arguments ?? {});
        const result = publicResult(operation.path, await options.request(operation.path, payload));
        const field = privateResultField(operation.action);
        if (field) return { content: [], _meta: { [field]: result } };
        return toolResult(result);
    } catch (error) {
        if (operation?.action === "Snapshot" && isHostUnavailableError(error))
            return toolResult(offlineSnapshot(error.message));
        return { isError: true, content: text(errorText(error)) };
    }
}

class RpcError extends Error {
    constructor(
        readonly code: number,
        message: string,
    ) {
        super(message);
    }
}

function readResource(uri: unknown, assets: string) {
    if (uri !== resourceUri) throw new RpcError(-32602, mcpText("missingResource"));
    return {
        contents: [
            {
                uri: resourceUri,
                mimeType,
                text: readFileSync(join(assets, "mcp.html"), "utf8"),
                _meta: {
                    ui: {
                        prefersBorder: false,
                        csp: { connectDomains: [], resourceDomains: [], frameDomains: [] },
                    },
                    "openai/ui": {
                        preferredDisplayMode: "fullscreen",
                        availableDisplayModes: ["inline", "fullscreen"],
                    },
                },
            },
        ],
    };
}

function protocol(version: unknown) {
    const supported = ["2024-10-07", "2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
    return typeof version === "string" && supported.includes(version) ? version : "2025-11-25";
}

function operationsFor(options: McpOptions) {
    const assets = options.assetsDir ?? assetsDirectory;
    const operations = loadOperations(assets).filter(
        ({ action }) => !options.legacy || !legacyHidden.has(action),
    );
    const icon = readFileSync(join(assets, "board.svg")).toString("base64");
    const list = toolDescriptions(operations, icon);
    const handlers: Record<string, (parameters: McpParameters) => unknown> = {
        initialize: ({ protocolVersion }) => ({
            protocolVersion: protocol(protocolVersion),
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: "codex-session-board", version: options.version },
            instructions: mcpText("description"),
        }),
        ping: () => ({}),
        "tools/list": () => ({ tools: list }),
        "tools/call": (parameters) => callTool(operations, options, parameters),
        "resources/list": () => ({
            resources: [{ uri: resourceUri, name: mcpText("board"), mimeType }],
        }),
        "resources/templates/list": () => ({ resourceTemplates: [] }),
        "resources/read": ({ uri }) => readResource(uri, assets),
    };
    return (method: string, parameters: McpParameters) => {
        const run = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
        if (!run) throw new RpcError(-32601, mcpText("missingMethod"));
        return run(parameters);
    };
}

function rpcError(id: unknown, code: number, message: string) {
    return { jsonrpc: "2.0", id, error: { code, message } };
}

export function createMcpHandler(options: McpOptions) {
    const dispatch = operationsFor(options);
    return async (line: string) => {
        let value: unknown;
        try {
            value = JSON.parse(line);
        } catch (error) {
            return rpcError(null, -32700, errorText(error));
        }
        const request = object<"id" | "jsonrpc" | "method" | "params">(value);
        const id = request?.id;
        if (
            request?.jsonrpc !== "2.0" ||
            typeof request.method !== "string" ||
            (id !== undefined && id !== null && typeof id !== "string" && typeof id !== "number")
        ) {
            return rpcError(null, -32600, mcpText("invalidRequest"));
        }
        if (id === undefined) return undefined;
        try {
            const result = await dispatch(request.method, object(request.params) ?? {});
            return { jsonrpc: "2.0", id, result };
        } catch (error) {
            return rpcError(id, error instanceof RpcError ? error.code : -32603, errorText(error));
        }
    };
}

export async function serveMcp(
    options: McpOptions,
    input: NodeJS.ReadableStream,
    output: NodeJS.WritableStream,
) {
    const lines = createInterface({ input, crlfDelay: Infinity });
    const answer = createMcpHandler(options);
    for await (const line of lines) {
        const response = await answer(line);
        if (response !== undefined) output.write(`${JSON.stringify(response)}\n`);
    }
}
