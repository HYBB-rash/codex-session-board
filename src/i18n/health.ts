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

export const healthStatus = messages({
    connected: { "en-US": "Connected", "zh-CN": "已连接" },
    unreachable: { "en-US": "Can’t connect right now", "zh-CN": "暂时无法连接" },
    unconfirmed: {
        "en-US": "Showing saved sessions. Last update unknown.",
        "zh-CN": "显示已有会话，更新时间待确认",
    },
    waiting: { "en-US": "Waiting for sessions", "zh-CN": "正在等待读取会话" },
    incomplete: { "en-US": "Some sessions haven’t loaded", "zh-CN": "会话列表尚未读取完整" },
    runtimePending: { "en-US": "Automatic status isn’t connected", "zh-CN": "自动状态尚未连接" },
    groupsPending: { "en-US": "Status groups haven’t been confirmed", "zh-CN": "状态分组尚未确认" },
    listUnavailable: { "en-US": "Can’t refresh the session list", "zh-CN": "会话列表暂时无法更新" },
    listStale: {
        "en-US": "Can’t refresh sessions. Showing saved records.",
        "zh-CN": "会话列表暂时无法更新，显示已有记录",
    },
    readFailed: {
        "en-US": "No sessions loaded. Check the connection.",
        "zh-CN": "尚未读取会话，请检查连接",
    },
    readOnly: {
        "en-US": "You can view sessions but can’t edit them right now",
        "zh-CN": "可以查看会话，暂时不能修改",
    },
    someReadOnly: {
        "en-US": "Some sessions are read-only for now",
        "zh-CN": "部分会话暂时不能修改",
    },
    updatesPartial: {
        "en-US": "Some automatic status updates are incomplete",
        "zh-CN": "部分自动状态更新未完成",
    },
    groupsStale: {
        "en-US": "Can’t load status groups. Keeping sessions in their previous positions.",
        "zh-CN": "状态分组暂不可读，保留上次位置",
    },
    projectsStale: {
        "en-US": "Can’t load projects. Keeping previous assignments.",
        "zh-CN": "项目列表暂不可读，保留上次分类",
    },
    projectsPending: {
        "en-US": "Some project assignments need confirmation",
        "zh-CN": "部分会话的项目归属待确认",
    },
    historyStale: {
        "en-US": "Some session history is unavailable. Keeping saved records.",
        "zh-CN": "部分会话历史暂不可读，保留已有记录",
    },
    recordsUnavailable: {
        "en-US": "Can’t read session management records",
        "zh-CN": "暂时无法读取管理记录",
    },
    archivesStale: { "en-US": "Archive records haven’t been updated", "zh-CN": "归档记录尚未更新" },
    listLoaded: { "en-US": "Session list loaded", "zh-CN": "会话列表已读取" },
    projectsWaiting: { "en-US": "Projects haven’t loaded yet", "zh-CN": "项目列表尚未读取" },
    projectsUpdating: { "en-US": "Updating the project list", "zh-CN": "正在更新项目列表" },
    projectsIncomplete: {
        "en-US": "Some projects haven’t loaded",
        "zh-CN": "项目列表尚未读取完整",
    },
    projectsCached: { "en-US": "Showing the last project list", "zh-CN": "显示上次项目列表" },
    catalogUpdating: { "en-US": "Updating the host catalog", "zh-CN": "正在更新主机目录" },
    catalogCached: {
        "en-US": "Showing the last host catalog snapshot",
        "zh-CN": "显示上次主机目录快照",
    },
    catalogIncomplete: {
        "en-US": "Host catalog partially loaded",
        "zh-CN": "主机目录尚未读取完整",
    },
    catalogLoaded: { "en-US": "Host catalog fully loaded", "zh-CN": "主机目录已读取完整" },
    deferredStale: {
        "en-US": "The Deferred list hasn’t been updated",
        "zh-CN": "待处理列表尚未更新",
    },
    catalogStale: {
        "en-US": "Can’t refresh the host catalog. Keeping previous results.",
        "zh-CN": "主机目录暂时无法更新，保留上次结果",
    },
    unsupported: { "en-US": "Host management unavailable", "zh-CN": "暂不支持管理" },
    partialData: { "en-US": "Some data hasn’t been updated", "zh-CN": "部分资料未更新" },
    hostUnavailable: {
        "en-US": "Can’t load sessions from this host",
        "zh-CN": "暂时无法读取这台主机的会话",
    },
    disabledCached: {
        "en-US": "Not connected · Showing cached sessions",
        "zh-CN": "尚未连接 · 显示缓存",
    },
    disabledEmpty: {
        "en-US": "Not connected · No sessions loaded",
        "zh-CN": "尚未连接 · 尚未读取会话",
    },
    removedCached: {
        "en-US": "Host removed · Showing cached sessions",
        "zh-CN": "主机已移除 · 显示缓存",
    },
    removedEmpty: {
        "en-US": "Host removed · No sessions loaded",
        "zh-CN": "主机已移除 · 尚未读取会话",
    },
});

export const healthText = messages({
    cached: { "en-US": "{status} · Cached on {date}", "zh-CN": "{status} · {date} 的缓存" },
    prior: { "en-US": "Last known status · {status}", "zh-CN": "上次记录 · {status}" },
    detail: { "en-US": "{label}: {reason}", "zh-CN": "{label}：{reason}" },
});
