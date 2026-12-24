import { messages } from "./core.js";

export const operationTitle = messages({
    Snapshot: { "en-US": "Read session status", "zh-CN": "读取会话状态" },
    Update: {
        "en-US":
            "Save a session note, edit the reason for deferring, defer a session, or resume automatic management",
        "zh-CN": "提交 Codex 会话备注、修改搁置原因、搁置或恢复自动管理意图",
    },
    Sort: { "en-US": "Set the sort order for a column", "zh-CN": "设置栏目排序" },
    ReplySortScope: {
        "en-US": "Register the sessions in the current filter for sorting by latest reply",
        "zh-CN": "登记看板当前筛选中的更新排序会话",
    },
    Archive: { "en-US": "Archive a session", "zh-CN": "归档一条会话" },
    ArchiveBatches: { "en-US": "Read archive results", "zh-CN": "读取归档结果" },
    ArchiveRead: { "en-US": "Read an archived session", "zh-CN": "读取已归档会话" },
    ArchiveRestore: { "en-US": "Restore an archived session", "zh-CN": "恢复已归档会话" },
    ArchiveBatchCheck: {
        "en-US": "Check the archive result in Codex",
        "zh-CN": "核对原生归档结果",
    },
    Open: {
        "en-US": "Open an existing session in Codex and close the board",
        "zh-CN": "在 Codex 中打开已有会话并关闭看板",
    },
    PreviewReply: {
        "en-US": "Preview the most recent complete reply",
        "zh-CN": "预览最近一条完整回复",
    },
    New: { "en-US": "Open the new session page", "zh-CN": "打开新建会话页" },
    NewReset: {
        "en-US": "Confirm that the new session result has been checked",
        "zh-CN": "确认已核对新建结果",
    },
    ProjectAssign: {
        "en-US": "Confirm the project for a new session",
        "zh-CN": "确认新会话项目归属",
    },
    ProjectCatalog: { "en-US": "List projects for management", "zh-CN": "读取项目管理列表" },
    ProjectRemovePreview: {
        "en-US": "Preview the impact of removing a project",
        "zh-CN": "核对移除项目的影响",
    },
    ProjectSubmit: { "en-US": "Run a confirmed project action", "zh-CN": "执行已确认的项目操作" },
    Connect: {
        "en-US": "Check the host and open remote connection settings in Codex",
        "zh-CN": "核对主机并打开 Codex 远程连接设置",
    },
    SshSetup: {
        "en-US": "Open remote connection settings in Codex and close the board",
        "zh-CN": "打开 Codex 远程连接设置并关闭看板",
    },
    Refresh: { "en-US": "Discover sessions again", "zh-CN": "重新发现" },
    PluginUpdateStatus: { "en-US": "Read plugin update status", "zh-CN": "读取插件更新状态" },
    PluginUpdateStart: {
        "en-US": "Check for and install a local plugin candidate",
        "zh-CN": "检查并安装本机插件候选版",
    },
});

export const mcpText = messages({
    board: { "en-US": "Session board", "zh-CN": "会话看板" },
    description: {
        "en-US": "View and manage sessions on hosts connected to the current Codex window.",
        "zh-CN": "会话看板。通过当前 Codex 窗口的已连接主机读取和管理会话。",
    },
    missingTool: { "en-US": "Unknown board tool.", "zh-CN": "未知看板工具" },
    missingResource: { "en-US": "Unknown UI resource.", "zh-CN": "未知界面资源" },
    missingMethod: { "en-US": "Unknown MCP method.", "zh-CN": "未知 MCP 方法" },
    invalidRequest: { "en-US": "Invalid MCP request.", "zh-CN": "MCP 请求无效" },
});
