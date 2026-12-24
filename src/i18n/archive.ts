import { messages } from "./core.js";

export const archiveText = messages({
    history: { "en-US": "Archived sessions", "zh-CN": "已归档会话" },
    hint: { "en-US": "Search by title, host, or project", "zh-CN": "搜索标题、主机或项目" },
    search: { "en-US": "Search archived sessions", "zh-CN": "搜索已归档会话" },
    open: { "en-US": "Open", "zh-CN": "打开" },
    restore: { "en-US": "Restore", "zh-CN": "恢复" },
    restoring: { "en-US": "Restoring…", "zh-CN": "恢复中…" },
    back: { "en-US": "Back to archived sessions", "zh-CN": "返回已归档会话" },
    reading: { "en-US": "Loading session…", "zh-CN": "正在读取会话…" },
    noText: { "en-US": "This session has no text messages.", "zh-CN": "此会话没有文本记录。" },
    you: { "en-US": "You", "zh-CN": "你" },
    incomplete: {
        "en-US": "Work shows only archives already loaded in the client.",
        "zh-CN": "Work 只显示客户端已加载的归档记录。",
    },
    checked: { "en-US": "Checked {date}", "zh-CN": "核对于 {date}" },
    cached: {
        "en-US": "Last confirmed state. Waiting for the client to verify.",
        "zh-CN": "上次确认，客户端待核对",
    },
    clientUnavailable: {
        "en-US": "The client hasn’t loaded this conversation yet.",
        "zh-CN": "客户端尚未加载正文",
    },
    hostUnavailable: {
        "en-US": "Last confirmed state. Host temporarily unavailable.",
        "zh-CN": "上次确认，主机暂不可用",
    },
    pageLoading: { "en-US": "Loading ChatGPT archives…", "zh-CN": "正在读取 ChatGPT 归档…" },
    more: { "en-US": "Load more ChatGPT archives", "zh-CN": "加载更多 ChatGPT 归档" },
    loading: { "en-US": "Loading archived sessions…", "zh-CN": "正在读取归档会话…" },
    partialSearch: {
        "en-US": "No matches in the archived sessions loaded so far.",
        "zh-CN": "已读取的归档会话中没有匹配结果。",
    },
    partialEmpty: {
        "en-US": "No archived sessions loaded so far.",
        "zh-CN": "已读取的记录中暂无归档会话。",
    },
    noMatches: { "en-US": "No matching sessions.", "zh-CN": "没有匹配的会话。" },
    empty: { "en-US": "No archived sessions yet.", "zh-CN": "暂无已归档会话。" },
    archivedAt: { "en-US": "Archived {date}", "zh-CN": "归档于 {date}" },
    confirmedAt: { "en-US": "Archive confirmed {date}", "zh-CN": "确认归档于 {date}" },
    unknownDate: { "en-US": "Archive date unknown", "zh-CN": "归档时间未知" },
    finding: {
        "en-US": "Looking up this archived session in the app…",
        "zh-CN": "正在从 App 读取归档会话…",
    },
    active: {
        "en-US": "The app shows that this session is no longer archived.",
        "zh-CN": "App 显示此会话当前未归档。",
    },
    notListed: {
        "en-US": "This session isn’t in the current archive list.",
        "zh-CN": "当前归档列表中没有此会话。",
    },
    recent: { "en-US": "Recent results", "zh-CN": "近期结果" },
    unread: {
        "en-US": {
            one: "Recent results, {count} unread result",
            other: "Recent results, {count} unread results",
        },
        "zh-CN": "近期结果，{count} 条未读",
    },
    noResults: { "en-US": "No results yet.", "zh-CN": "暂无操作结果。" },
    announce: { "en-US": "{label}. {title}", "zh-CN": "{label}。{title}" },
    announceReason: {
        "en-US": "{label}. {title}. {reason}",
        "zh-CN": "{label}。{title}。{reason}",
    },
    viewArchive: { "en-US": "View archived session", "zh-CN": "查看归档条目" },
    viewSession: { "en-US": "View session", "zh-CN": "查看会话" },
    finishRestore: { "en-US": "Find card to finish restoring", "zh-CN": "定位卡片以完成恢复" },
    locate: { "en-US": "Find session card", "zh-CN": "定位会话卡片" },
    archiving: { "en-US": "Archiving", "zh-CN": "归档中" },
    pending: { "en-US": "Pending check", "zh-CN": "待核对" },
    lostReceipt: {
        "en-US": "No archive confirmation was received. Select “Refresh” to check again. {reason}",
        "zh-CN": "未收到归档回执。可用「刷新」核对：{reason}",
    },
    restoreUnconfirmed: {
        "en-US": "Couldn’t confirm the restore result. {reason}",
        "zh-CN": "未能确认恢复结果。{reason}",
    },
    hostRejected: { "en-US": "The host refused to archive this session.", "zh-CN": "宿主拒绝归档" },
    missingReceipt: {
        "en-US": "The host didn’t confirm the restore result.",
        "zh-CN": "宿主未提供可确认的恢复回执",
    },
    wrongTarget: {
        "en-US": "The archive confirmation is for a different session.",
        "zh-CN": "归档回执与目标会话不符",
    },
    outcome: { "en-US": "{label}. {reason}", "zh-CN": "{label}。{reason}" },
    chooseAgain: {
        "en-US": "Select the session to archive again.",
        "zh-CN": "请重新选择要归档的会话",
    },
    sessionChanged: {
        "en-US": "The session changed. Check it before archiving.",
        "zh-CN": "会话已变更，请核对后再归档",
    },
    checkArchive: {
        "en-US": "Archiving hasn’t been confirmed. Refresh to check.",
        "zh-CN": "归档结果待核对，请刷新查看",
    },
    checkRestore: {
        "en-US": "Restoring hasn’t been confirmed. Refresh to check.",
        "zh-CN": "恢复结果待核对，请刷新查看",
    },
});

export const resultLabel = messages({
    archived: { "en-US": "Session archived", "zh-CN": "已归档会话" },
    "archive-rejected": { "en-US": "Archive incomplete", "zh-CN": "归档未完成" },
    restored: { "en-US": "Session restored", "zh-CN": "会话已恢复" },
    "restore-rejected": { "en-US": "Restore incomplete", "zh-CN": "恢复未完成" },
    "restore-partial": {
        "en-US": "Session restored, placement pending",
        "zh-CN": "会话已恢复，尚未归位",
    },
});
