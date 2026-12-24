import { App, applyDocumentTheme, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { privateResultField } from "../../../compat/mcp-result.js";
import type { OperationMetadata } from "../../../compat/operation-registry.js";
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
    if (protocol !== "https:" && protocol !== "http:") throw new Error("链接协议不受支持");
    await connection;
    const { isError } = await app.openLink({ url });
    if (isError) throw new Error("无法打开链接");
};

mountBoardPage(
    document.body,
    async (path, body, _origin, signal) => {
        await connection;
        signal?.throwIfAborted();
        const operation = __BOARD_OPERATIONS__.find(
            (item) => item.path === path && item.method === (body === undefined ? "GET" : "POST"),
        );
        if (!operation) throw new Error("未知看板操作");
        const result = await app.callServerTool(
            { name: operation.tool, arguments: { ...body } },
            signal && { signal },
        );
        const text = result.content?.find((item) => item.type === "text")?.text;
        if (result.isError) throw new Error(text || "看板操作失败");
        const field = privateResultField(operation.action);
        const privateValue = field && result._meta?.[field];
        if (privateValue) return privateValue;
        if (result.structuredContent) return result.structuredContent;
        if (text) return JSON.parse(text);
        throw new Error("看板返回了空结果");
    },
    { entry: "mcp" },
);

declare const __VERSION__: string;
declare const __BOARD_OPERATIONS__: OperationMetadata[];
