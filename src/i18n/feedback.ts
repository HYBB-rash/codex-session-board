import { messages } from "./core.js";

export const feedbackText = messages({
    busy: {
        "en-US": "Another action is in progress for this session.",
        "zh-CN": "此会话已有操作正在处理",
    },
    missing: { "en-US": "The board is missing element {id}.", "zh-CN": "缺少看板元素 {id}" },
    offline: {
        "en-US": "Can’t open the session because its host is unavailable.",
        "zh-CN": "主机暂不可用，无法打开会话。",
    },
    opening: { "en-US": "Opening the Codex session…", "zh-CN": "正在打开 Codex 会话…" },
    sent: { "en-US": "Requested to open the session in Codex.", "zh-CN": "已发送会话跳转请求。" },
    link: { "en-US": "Couldn’t open the link in the reply.", "zh-CN": "无法打开回复中的链接。" },
    refresh: { "en-US": "Couldn’t refresh. Try again later.", "zh-CN": "刷新失败，请稍后再试。" },
    remote: {
        "en-US": "Opened the Codex remote connection settings",
        "zh-CN": "已打开 Codex 远程连接设置",
    },
    drop: {
        "en-US": "Release to move the session to the target column.",
        "zh-CN": "拖到目标状态列后松开鼠标。",
    },
    blocked: {
        "en-US": "You can’t move this session to that column right now.",
        "zh-CN": "当前不能移入此状态列。",
    },
    same: { "en-US": "Status unchanged.", "zh-CN": "状态未改变。" },
});
