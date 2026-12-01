function operation<Action extends string>(
    action: Action,
    method: "GET" | "POST",
    path: string,
    title: string,
    readOnly = method === "GET",
) {
    const tool = `board${action.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;
    return { action, method, path, tool, title, readOnly };
}

export const operations = [
    operation("Snapshot", "GET", "/api/sessions", "读取会话状态"),
    operation("Update", "POST", "/api/state", "确认工作状态"),
    operation("Sort", "POST", "/api/column-sort", "设置栏目排序"),
    operation("Archive", "POST", "/api/archive", "归档一条会话"),
    operation("ArchiveBatches", "GET", "/api/archive-batches", "读取归档结果"),
    operation("ArchiveRead", "POST", "/api/archive-read", "读取已归档会话", true),
    operation("ArchiveRestore", "POST", "/api/archive-restore", "恢复已归档会话"),
    operation("ArchiveBatchCheck", "POST", "/api/archive-batches/check", "核对原生归档结果", true),
    operation("Open", "POST", "/api/open", "打开已有会话", true),
    operation("PreviewReply", "POST", "/api/preview-reply", "预览最近一条完整回复", true),
    operation("New", "POST", "/api/new", "打开新建会话页"),
    operation("NewReset", "POST", "/api/new/reset", "确认已核对新建结果"),
    operation("ProjectAssign", "POST", "/api/project/assign", "确认新会话项目归属"),
    operation("ProjectCatalog", "GET", "/api/projects", "读取项目管理列表"),
    operation(
        "ProjectRemovePreview",
        "POST",
        "/api/projects/remove-preview",
        "核对移除项目的影响",
        true,
    ),
    operation("ProjectSubmit", "POST", "/api/projects/submit", "执行已确认的项目操作"),
    operation("Connect", "POST", "/api/connect", "连接已登记的远程主机"),
    operation("SshSetup", "POST", "/api/ssh-setup", "设置远程新建连接"),
    operation("Refresh", "POST", "/api/refresh", "重新发现"),
    operation("PluginUpdateStatus", "GET", "/api/plugin-update", "读取插件更新状态"),
    operation("PluginUpdateStart", "POST", "/api/plugin-update", "检查并安装本机插件候选版"),
];

export type OperationAction = (typeof operations)[number]["action"];
