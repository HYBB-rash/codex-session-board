import { messages } from "./core.js";

export const sidebarText = messages({
    scope: { "en-US": "Sidebar project scope", "zh-CN": "侧栏项目范围" },
    expand: { "en-US": "Open the full session board", "zh-CN": "展开完整会话面板" },
    loading: { "en-US": "Loading sessions…", "zh-CN": "正在读取会话…" },
    failed: {
        "en-US": "Couldn’t load sessions. Check the connection details on the board.",
        "zh-CN": "暂时无法读取会话，请在看板查看连接详情。",
    },
    pending: {
        "en-US": "The current project is unconfirmed. Showing all sessions for now.",
        "zh-CN": "当前会话的项目待确认，暂显示全部。",
    },
    selected: { "en-US": "Selected project", "zh-CN": "所选项目" },
    followCurrent: { "en-US": "Follow current session", "zh-CN": "跟随当前会话" },
    following: { "en-US": "Following · {name}", "zh-CN": "跟随 · {name}" },
    projectLoading: { "en-US": "Loading project…", "zh-CN": "项目资料读取中" },
    projectUnavailable: { "en-US": "Project name unavailable", "zh-CN": "项目名称暂不可读" },
    pin: { "en-US": "Pin in this group", "zh-CN": "在当前分组置顶" },
    unpin: { "en-US": "Unpin", "zh-CN": "取消置顶" },
    temporaryPin: {
        "en-US": "Local storage is unavailable. Your pin settings apply only in this window.",
        "zh-CN": "本机存储不可用，本次置顶设置仅在当前窗口生效。",
    },
});

export const sidebarAction = messages({
    more: {
        "en-US": "More actions for {title}, {origin}",
        "zh-CN": "更多操作，{title}，{origin}",
    },
    copy: {
        "en-US": "Copy link to {title}, {origin}",
        "zh-CN": "复制会话链接，{title}，{origin}",
    },
    archive: { "en-US": "Archive {title}, {origin}", "zh-CN": "归档会话，{title}，{origin}" },
    info: {
        "en-US": "Session details for {title}, {origin}",
        "zh-CN": "会话信息，{title}，{origin}",
    },
    pin: {
        "en-US": "Pin {title} in this group, {origin}",
        "zh-CN": "组内置顶，{title}，{origin}",
    },
});

export const sidebarInfo = messages({
    state: { "en-US": "Board status", "zh-CN": "管理状态" },
    execution: { "en-US": "Execution", "zh-CN": "执行情况" },
    unknown: { "en-US": "Unconfirmed", "zh-CN": "待确认" },
    updated: { "en-US": "Last updated", "zh-CN": "最近更新" },
    note: { "en-US": "Note", "zh-CN": "备注" },
    deferred: { "en-US": "Reason for deferring", "zh-CN": "搁置原因" },
    blocked: { "en-US": "Can’t archive", "zh-CN": "无法归档" },
});
