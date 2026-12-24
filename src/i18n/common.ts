import { messages } from "./core.js";

export const common = messages({
    language: { "en-US": "Language", "zh-CN": "语言" },
    automatic: { "en-US": "Follow client", "zh-CN": "跟随客户端" },
    view: { "en-US": "View", "zh-CN": "视图" },
    showRunning: { "en-US": "Show sessions in progress", "zh-CN": "显示进行中" },
    hideRunning: { "en-US": "Hide sessions in progress", "zh-CN": "隐藏进行中" },
    sessionScope: { "en-US": "Session scope", "zh-CN": "会话范围" },
    active: { "en-US": "Active sessions", "zh-CN": "活动会话" },
    cached: { "en-US": "Cached history", "zh-CN": "历史缓存" },
    board: { "en-US": "Codex session board", "zh-CN": "Codex 会话看板" },
    notRead: { "en-US": "Not loaded yet", "zh-CN": "尚未读取" },
    close: { "en-US": "Close", "zh-CN": "关闭" },
    cancel: { "en-US": "Cancel", "zh-CN": "取消" },
    save: { "en-US": "Save", "zh-CN": "保存" },
    saving: { "en-US": "Saving…", "zh-CN": "保存中…" },
    allSessions: { "en-US": "All sessions", "zh-CN": "全部会话" },
    daily: { "en-US": "Daily sessions", "zh-CN": "日常会话" },
    untitledProject: { "en-US": "Untitled project", "zh-CN": "未命名项目" },
    newSession: { "en-US": "New session", "zh-CN": "新会话" },
    unknownSource: { "en-US": "Source unconfirmed", "zh-CN": "来源待确认" },
    unnamed: { "en-US": "Untitled session", "zh-CN": "未命名会话" },
    host: { "en-US": "Host", "zh-CN": "主机" },
    project: { "en-US": "Project", "zh-CN": "项目" },
    archive: { "en-US": "Archive session", "zh-CN": "归档会话" },
    unplaced: { "en-US": "Unassigned sessions", "zh-CN": "未归列会话" },
    count: {
        "en-US": { one: "{count} session", other: "{count} sessions" },
        "zh-CN": "{count} 条会话",
    },
});

export const stateName = messages({
    in_progress: { "en-US": "In progress", "zh-CN": "进行中" },
    review: { "en-US": "To review", "zh-CN": "待审阅" },
    deferred: { "en-US": "Deferred", "zh-CN": "待处理" },
    blocked: { "en-US": "Blocked", "zh-CN": "已阻塞" },
});
