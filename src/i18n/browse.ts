import { messages } from "./core.js";

export const browse = messages({
    search: { "en-US": "Search sessions", "zh-CN": "搜索会话" },
    close: { "en-US": "Close search", "zh-CN": "关闭搜索" },
    filter: { "en-US": "Filter", "zh-CN": "筛选" },
    clear: { "en-US": "Clear filter for {label} · {name}", "zh-CN": "清除{label}筛选，{name}" },
    everywhere: {
        "en-US": "Search sessions, projects, or paths…",
        "zh-CN": "搜索会话、项目或路径…",
    },
    within: { "en-US": "Search within this selection…", "zh-CN": "在当前范围搜索…" },
    describe: {
        "en-US": "Search sessions, project names, or paths",
        "zh-CN": "搜索会话、项目名称或路径",
    },
    searchAll: { "en-US": "Search all projects", "zh-CN": "搜索所有项目" },
    loading: { "en-US": "Loading ChatGPT sessions…", "zh-CN": "正在读取 ChatGPT 会话…" },
    more: { "en-US": "Load more ChatGPT sessions", "zh-CN": "加载更多 ChatGPT 会话" },
    read: {
        "en-US": {
            one: "{count} session loaded for this host",
            other: "{count} sessions loaded for this host",
        },
        "zh-CN": "当前主机已读取 {count} 条",
    },
    total: {
        "en-US": {
            one: "{count} session in this host selection",
            other: "{count} sessions in this host selection",
        },
        "zh-CN": "当前主机范围共 {count} 条",
    },
    found: {
        "en-US": { one: "{count} match", other: "{count} matches" },
        "zh-CN": "找到 {count} 条",
    },
    partial: {
        "en-US": {
            one: "{count} match in loaded sessions",
            other: "{count} matches in loaded sessions",
        },
        "zh-CN": "已读取的会话中找到 {count} 条",
    },
    reveal: {
        "en-US": "Show sessions in progress for this search only",
        "zh-CN": "仅在本次搜索中显示进行中会话",
    },
    show: { "en-US": "Show running sessions temporarily", "zh-CN": "临时显示进行中" },
    showCount: {
        "en-US": "Show running sessions temporarily ({count})",
        "zh-CN": "临时显示进行中（{count}）",
    },
});

export const emptyText = messages({
    workGap: {
        "en-US": "Some Work sessions haven’t loaded yet",
        "zh-CN": "部分 Work 会话尚未读取",
    },
    gap: { "en-US": "Some sessions may be missing", "zh-CN": "会话列表可能不完整" },
    unknown: {
        "en-US": "Can’t confirm which sessions belong to this project",
        "zh-CN": "暂时无法确认这个项目的会话",
    },
    back: { "en-US": "Back to all sessions", "zh-CN": "返回全部会话" },
    noMatches: { "en-US": "No matches in loaded sessions", "zh-CN": "已读取的会话中没有匹配项" },
    noMatchesHere: {
        "en-US": "No matching sessions in this selection",
        "zh-CN": "当前范围内没有匹配的会话",
    },
    clear: { "en-US": "Clear search", "zh-CN": "清空搜索" },
    filtered: { "en-US": "No sessions match these filters", "zh-CN": "没有符合筛选条件的会话" },
    reset: { "en-US": "Clear filters", "zh-CN": "清除筛选" },
    history: { "en-US": "No cached history in this selection", "zh-CN": "当前范围内没有历史缓存" },
    active: { "en-US": "View active sessions", "zh-CN": "查看活动会话" },
    daily: { "en-US": "No daily sessions yet", "zh-CN": "这里暂时没有日常会话" },
    explain: {
        "en-US": "Sessions without a project appear here.",
        "zh-CN": "不属于任何项目的会话会出现在这里。",
    },
    project: { "en-US": "No active sessions in this project", "zh-CN": "这个项目暂时没有活动会话" },
    none: { "en-US": "No sessions to display", "zh-CN": "暂时没有可显示的会话" },
    first: {
        "en-US": "Your session will appear here after you send a message.",
        "zh-CN": "发送第一条消息后，在这里查看会话。",
    },
    start: { "en-US": "＋ New session", "zh-CN": "＋ 新建会话" },
    hidden: { "en-US": "Sessions in progress are hidden", "zh-CN": "进行中的会话已隐藏" },
    reading: { "en-US": "Loading sessions…", "zh-CN": "正在读取会话…" },
    details: { "en-US": "View connection details", "zh-CN": "查看连接详情" },
    work: { "en-US": "Loading Work sessions…", "zh-CN": "正在读取 Work 会话…" },
});
