import { messages } from "./core.js";

export const archiveText = messages({
    history: { "en-US": "Archived sessions", "zh-CN": "已归档会话" },
    hint: { "en-US": "Search by title, host, or project", "zh-CN": "搜索标题、主机或项目" },
    search: { "en-US": "Search archived sessions", "zh-CN": "搜索已归档会话" },
    open: { "en-US": "Open", "zh-CN": "打开" },
    restore: { "en-US": "Restore", "zh-CN": "恢复" },
    restoring: { "en-US": "Restoring…", "zh-CN": "恢复中…" },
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
