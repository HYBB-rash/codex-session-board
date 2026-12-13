import { columnSortValues, todoSortColumn } from "../extensions/column-sort.js";
import { labels } from "../extensions/placement.js";
import { projectActions } from "../extensions/project-management-types.js";
import { cloudStates, sessionIntents } from "../extensions/session-intent.js";

export type Schema = {
    type: string | readonly string[];
    enum?: readonly unknown[];
    const?: unknown;
    maxLength?: number;
    minimum?: number;
    properties?: Record<string, Schema>;
    required?: string[];
    additionalProperties?: false;
};

type Definition = [
    method: "GET" | "POST",
    path: string,
    title: string,
    schema?: Schema,
    readOnly?: true,
];

const text = { type: "string" };
const integer = { type: "integer", minimum: 0 };
const nullableText = { type: ["string", "null"] } as const;
const confirmed = { type: "boolean", const: true };
const states = Object.keys(labels);

function fields(properties: Record<string, Schema> = {}, required: string[] = []): Schema {
    return { type: "object", properties, required, additionalProperties: false };
}

function textFields(...names: string[]): Record<string, Schema> {
    return Object.fromEntries(names.map((name) => [name, text]));
}

function requiredText(...names: string[]): Schema {
    return fields(textFields(...names), names);
}

function confirmedText(...names: string[]): Schema {
    return fields({ ...textFields(...names), confirmed }, [...names, "confirmed"]);
}

function oneOf(...values: string[]): Schema {
    return { ...text, enum: values };
}

const cardVersion = {
    id: text,
    version: integer,
    inputVersion: integer,
    sectionVersion: nullableText,
};
const cardRequired = ["id", "version", "inputVersion"];
const noArguments = fields();
const byId = requiredText("id");
const editCard = fields(
    {
        ...cardVersion,
        intent: oneOf(...sessionIntents, "set-cloud-state"),
        cloudState: oneOf(...cloudStates),
        note: { ...text, maxLength: 2000 },
        deferReason: { ...text, maxLength: 2000 },
    },
    [...cardRequired, "intent"],
);
const sortColumn = fields(
    {
        state: oneOf(...states, todoSortColumn),
        field: oneOf(...columnSortValues.field),
        direction: oneOf(...columnSortValues.direction),
        version: integer,
    },
    ["state", "field", "direction", "version"],
);
const archiveCard = fields(
    {
        ...cardVersion,
        attemptId: text,
        updatedAt: { type: "number" },
        turnId: nullableText,
        inputKey: nullableText,
    },
    [...cardRequired, "attemptId", "updatedAt"],
);
const newSession = fields(textFields("projectId", "requestId", "hostId", "operationId", "consent"));
const resetDraft = confirmedText("projectId", "requestId");
const assignProject = confirmedText("id", "projectId", "revision");
const previewRemoval = requiredText("projectId", "revision");
const changeProject = fields(
    {
        action: { ...text, enum: projectActions },
        operationId: { ...text, maxLength: 128 },
        ...textFields("hostId", "projectId", "revision", "name", "path", "nativeId", "token"),
    },
    ["action", "operationId"],
);
const setupConnection = fields(
    {
        action: oneOf("status", "preview", "apply", "decline", "restore", "recheck"),
        target: requiredText("hostname", "user", "port", "directory"),
        ...textFields("previewId", "targetId", "alias"),
    },
    ["action"],
);

const definitions: Record<string, Definition> = {
    Snapshot: ["GET", "/api/sessions", "读取会话状态"],
    Update: ["POST", "/api/state", "提交会话操作意图", editCard],
    Sort: ["POST", "/api/column-sort", "设置栏目排序", sortColumn],
    ReplySortScope: [
        "POST",
        "/api/reply-sort-scope",
        "登记看板当前筛选中的更新排序会话",
        fields(
            {
                client: { ...text, maxLength: 64 },
                accountScope: { ...text, maxLength: 64 },
                ids: { ...text, maxLength: 1800000 },
            },
            ["client", "accountScope", "ids"],
        ),
        true,
    ],
    Archive: ["POST", "/api/archive", "归档一条会话", archiveCard],
    ArchiveBatches: ["GET", "/api/archive-batches", "读取归档结果"],
    ArchiveRead: ["POST", "/api/archive-read", "读取已归档会话", byId, true],
    ArchiveRestore: ["POST", "/api/archive-restore", "恢复已归档会话", byId],
    ArchiveBatchCheck: ["POST", "/api/archive-batches/check", "核对原生归档结果", byId, true],
    Open: ["POST", "/api/open", "打开已有会话", byId, true],
    PreviewReply: ["POST", "/api/preview-reply", "预览最近一条完整回复", byId, true],
    New: ["POST", "/api/new", "打开新建会话页", newSession],
    NewReset: ["POST", "/api/new/reset", "确认已核对新建结果", resetDraft],
    ProjectAssign: ["POST", "/api/project/assign", "确认新会话项目归属", assignProject],
    ProjectCatalog: ["GET", "/api/projects", "读取项目管理列表"],
    ProjectRemovePreview: [
        "POST",
        "/api/projects/remove-preview",
        "核对移除项目的影响",
        previewRemoval,
        true,
    ],
    ProjectSubmit: ["POST", "/api/projects/submit", "执行已确认的项目操作", changeProject],
    Connect: ["POST", "/api/connect", "连接已登记的远程主机", requiredText("hostId")],
    SshSetup: ["POST", "/api/ssh-setup", "设置远程新建连接", setupConnection],
    Refresh: ["POST", "/api/refresh", "重新发现"],
    PluginUpdateStatus: ["GET", "/api/plugin-update", "读取插件更新状态"],
    PluginUpdateStart: ["POST", "/api/plugin-update", "检查并安装本机插件候选版"],
};

export const operationRegistry = Object.entries(definitions).map(
    ([action, [method, path, title, schema = noArguments, readOnly = method === "GET"]]) => ({
        action,
        method,
        path,
        tool: `board${action.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`,
        title,
        readOnly,
        schema,
    }),
);

export const operationMetadata = operationRegistry.map(
    ({ schema: _schema, ...metadata }) => metadata,
);
export type OperationMetadata = (typeof operationMetadata)[number];
