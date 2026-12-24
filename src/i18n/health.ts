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
    offline: { "en-US": "Board offline", "zh-CN": "看板离线" },
    offlineNow: { "en-US": "The board is temporarily offline", "zh-CN": "看板暂时离线" },
    stale: {
        "en-US": "Can’t refresh sessions. Showing the last results.",
        "zh-CN": "会话列表暂时无法更新，显示上次结果",
    },
    noSessions: { "en-US": "Can’t load sessions right now", "zh-CN": "暂时无法读取会话" },
    outdated: { "en-US": "Some data is out of date", "zh-CN": "部分数据尚未更新" },
    issues: {
        "en-US": { one: "{count} host needs attention", other: "{count} hosts need attention" },
        "zh-CN": "{count} 台主机需检查",
    },
    stillUnavailable: {
        "en-US": "Still can’t load sessions. Try again later.",
        "zh-CN": "仍然无法读取会话，请稍后再试。",
    },
    checked: { "en-US": "Connection checked.", "zh-CN": "已重新检查连接。" },
    connectFailed: {
        "en-US": "Couldn’t connect to this host. Check the remote connection settings.",
        "zh-CN": "未能连接这台主机，请检查远程连接设置。",
    },
    recheckFailed: {
        "en-US": "Connection check failed. Try again later.",
        "zh-CN": "重新检查失败，请稍后再试。",
    },
    connect: { "en-US": "Connect to this host", "zh-CN": "连接这台主机" },
    diagnostics: { "en-US": "Loading details and diagnostics", "zh-CN": "读取详情与技术诊断" },
    details: { "en-US": "Loading details", "zh-CN": "读取详情" },
    lastRead: { "en-US": "Last successful load: {date}", "zh-CN": "上次成功读取：{date}" },
    cached: { "en-US": "{status} · Cached on {date}", "zh-CN": "{status} · {date} 的缓存" },
    prior: { "en-US": "Last known status · {status}", "zh-CN": "上次记录 · {status}" },
    detail: { "en-US": "{label}: {reason}", "zh-CN": "{label}：{reason}" },
});

export const healthDetail = messages({
    listCached: {
        "en-US": "Session list: Showing cached sessions. Updates are unconfirmed.",
        "zh-CN": "会话列表：只显示缓存，尚未确认更新",
    },
    listStale: {
        "en-US": "Session list: Can’t refresh. Keeping saved records.",
        "zh-CN": "会话列表：暂时无法更新，保留已有记录",
    },
    listUnknown: {
        "en-US": "Session list: Last load unconfirmed.",
        "zh-CN": "会话列表：最近读取情况尚未确认",
    },
    listRead: { "en-US": "Session list: Loaded.", "zh-CN": "会话列表：已读取" },
    listPartial: { "en-US": "Session list: Partially loaded.", "zh-CN": "会话列表：尚未读取完整" },
    groupsDisabled: {
        "en-US": "Status groups: Native groups are off.",
        "zh-CN": "状态分组：不使用原生分组",
    },
    groupsStale: {
        "en-US": "Status groups: Updates unconfirmed. Keeping the previous positions.",
        "zh-CN": "状态分组：尚未确认更新，保留上次位置",
    },
    groupsRead: { "en-US": "Status groups: Verified.", "zh-CN": "状态分组：已读回" },
    runtimeOffline: {
        "en-US": "Automatic status: Disconnected. Keeping the previous status.",
        "zh-CN": "自动状态：尚未连接，保留原状态",
    },
    runtimePartial: {
        "en-US": "Automatic status: Some updates are incomplete.",
        "zh-CN": "自动状态：部分更新未完成",
    },
    runtimeReady: { "en-US": "Automatic status: Connected.", "zh-CN": "自动状态：已连接" },
    editsBlocked: {
        "en-US": "Editing and archiving: Temporarily unavailable.",
        "zh-CN": "修改与归档：暂不可用",
    },
    editsReadOnly: {
        "en-US": "Editing and archiving: Some sessions are read-only.",
        "zh-CN": "修改与归档：部分会话只读",
    },
    editsAvailable: {
        "en-US": "Editing and archiving: See the available actions on each card.",
        "zh-CN": "修改与归档：请以卡片上可用的操作为准",
    },
    projectsStale: {
        "en-US": "Showing the last project list. Updates haven’t been confirmed.",
        "zh-CN": "项目资料来自上次记录，暂未确认更新。",
    },
    projectsPending: {
        "en-US":
            "Some project assignments are unconfirmed. Select all projects on this host to see those sessions.",
        "zh-CN": "有会话的项目归属待确认，可在此主机的全部项目中查看。",
    },
    captured: { "en-US": "Catalog snapshot: {date}", "zh-CN": "目录快照时间：{date}" },
    catalogUpdating: {
        "en-US": "Refreshing the catalog. Showing the last available results.",
        "zh-CN": "目录正在刷新，当前先显示上次可用结果。",
    },
    connect: {
        "en-US": "Connect to see the latest sessions on this host.",
        "zh-CN": "连接后可以查看这台主机上的最新会话。",
    },
    checkLocal: {
        "en-US": "Make sure Codex is running on this device, then select “Check again”.",
        "zh-CN": "确认本机的 Codex 正在运行，然后点「重新检查」。",
    },
    checkRemote: {
        "en-US": "Check the remote connection to this host, then select “Check again”.",
        "zh-CN": "检查这台主机的远程连接，然后点「重新检查」。",
    },
    checkAccess: {
        "en-US": "Check your access to this host, then check the connection again.",
        "zh-CN": "请检查这台主机的访问权限，再重新检查连接。",
    },
    findSessions: {
        "en-US": "Go back to “All sessions” to find sessions with unconfirmed project assignments.",
        "zh-CN": "返回「全部会话」可以找到项目归属尚未确认的会话。",
    },
    checkFirst: {
        "en-US": "Select “Check again”. If the problem persists, expand the loading details.",
        "zh-CN": "先点「重新检查」。如果问题仍然存在，可以展开读取详情。",
    },
    otherIssues: { "en-US": "Other loading issues", "zh-CN": "其他读取问题" },
    checkDetails: {
        "en-US":
            "Check the connection again. If the problem persists, expand the diagnostics for details.",
        "zh-CN": "请重新检查连接。仍未恢复时，可展开技术诊断查看原因。",
    },
    issueSource: {
        "en-US":
            "Saved records are safe. Expand the diagnostics to identify which host is affected.",
        "zh-CN": "已有记录已保留。这里的问题尚未定位到具体主机，请展开诊断核对。",
    },
    changeHost: {
        "en-US": "Choose another host under “Filter” or go back to “All sessions”.",
        "zh-CN": "在「筛选」中选择其他主机，或返回「全部会话」。",
    },
    scope: {
        "en-US":
            "Your selection is unchanged. There’s no connection information for this host right now.",
        "zh-CN": "保留了原来的显示范围，当前没有这台主机的连接信息。",
    },
});
