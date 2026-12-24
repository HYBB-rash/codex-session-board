import { App, applyDocumentTheme, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { privateResultField } from "../../../compat/mcp-result.js";
import type { OperationMetadata } from "../../../compat/operation-registry.js";
import { localizedError } from "../../../i18n/diagnostics";
import { standalone } from "../../../i18n/standalone";
import { setMcpLocale } from "../../language";
import { mountBoardPage } from "../../mount";

const app = new App(
    { name: "Codex session board", version: __VERSION__ },
    { availableDisplayModes: ["inline", "fullscreen"] },
    { autoResize: false },
);

function applyContext(context: McpUiHostContext | undefined): void {
    if (context && "locale" in context) setMcpLocale(context.locale);
    if (context?.theme) applyDocumentTheme(context.theme);
    if (!context?.safeAreaInsets) return;
    for (const side of ["top", "right", "bottom", "left"] as const) {
        const inset = context.safeAreaInsets[side];
        if (Number.isFinite(inset) && inset >= 0) {
            document.documentElement.style.setProperty(`--host-inset-${side}`, `${inset}px`);
        }
    }
}

app.onhostcontextchanged = applyContext;
const connection = app.connect().then(() => applyContext(app.getHostContext()));
window.boardOpenLink = async (url) => {
    const { protocol } = new URL(url);
    if (protocol !== "https:" && protocol !== "http:")
        throw localizedError(() => standalone("protocol"));
    await connection;
    const { isError } = await app.openLink({ url });
    if (isError) throw localizedError(() => standalone("link"));
};

mountBoardPage(
    document.body,
    async (path, body, _origin, signal) => {
        await connection;
        signal?.throwIfAborted();
        const operation = __BOARD_OPERATIONS__.find(
            (item) => item.path === path && item.method === (body === undefined ? "GET" : "POST"),
        );
        if (!operation) throw localizedError(() => standalone("unknown"));
        const result = await app.callServerTool(
            { name: operation.tool, arguments: { ...body } },
            signal && { signal },
        );
        const text = result.content?.find((item) => item.type === "text")?.text;
        if (result.isError)
            throw text ? new Error(text) : localizedError(() => standalone("failed"));
        const field = privateResultField(operation.action);
        const privateValue = field && result._meta?.[field];
        if (privateValue) return privateValue;
        if (result.structuredContent) return result.structuredContent;
        if (text) return JSON.parse(text);
        throw localizedError(() => standalone("empty"));
    },
    { entry: "mcp" },
);

declare const __VERSION__: string;
declare const __BOARD_OPERATIONS__: OperationMetadata[];
