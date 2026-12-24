import { messages } from "./core.js";

export const diagnosticLabel = messages({
    sessions: { "en-US": "Session list", "zh-CN": "会话列表" },
    runtime: { "en-US": "Automatic status", "zh-CN": "自动状态" },
    native: { "en-US": "Status groups", "zh-CN": "状态分组" },
    records: { "en-US": "Task records", "zh-CN": "任务记录" },
    updates: { "en-US": "Status updates", "zh-CN": "状态更新" },
    writes: { "en-US": "Write access", "zh-CN": "修改权限" },
    projects: { "en-US": "Project list", "zh-CN": "项目列表" },
    ownership: { "en-US": "Folder ownership", "zh-CN": "目录归属" },
    history: { "en-US": "Turn history", "zh-CN": "轮次历史" },
    archives: { "en-US": "Archive history", "zh-CN": "归档历史" },
    migration: { "en-US": "Legacy archive migration", "zh-CN": "旧待归档迁移" },
    coverage: { "en-US": "Catalog coverage", "zh-CN": "目录覆盖" },
    remote: { "en-US": "Remote projects", "zh-CN": "远程项目读取" },
    cache: { "en-US": "Remote cache", "zh-CN": "远程缓存读取" },
    service: { "en-US": "Board service", "zh-CN": "看板服务" },
});

export const healthText = messages({
    detail: { "en-US": "{label}: {reason}", "zh-CN": "{label}：{reason}" },
});
