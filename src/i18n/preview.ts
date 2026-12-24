import { messages } from "./core.js";

export const replyText = messages({
    heading: { "en-US": "Reply preview", "zh-CN": "回复预览" },
    body: { "en-US": "Assistant reply", "zh-CN": "助手回复正文" },
    open: { "en-US": "Open original session ↗", "zh-CN": "进入原会话 ↗" },
    retry: { "en-US": "Retry", "zh-CN": "重试读取" },
    readNew: { "en-US": "View new reply", "zh-CN": "查看新答复" },
    metadata: { "en-US": "{host} · {time}", "zh-CN": "{host} · {time}" },
});

export const replyStatus = messages({
    loading: { "en-US": "Loading reply…", "zh-CN": "正在读取回复…" },
    failed: {
        "en-US": "Couldn’t load the reply. Try again or open the original session.",
        "zh-CN": "读取回复失败。请重试或进入原会话核对。",
    },
    newer: {
        "en-US": "A new reply is ready. You’re reading the previous one.",
        "zh-CN": "新答复已完成 · 当前仍在阅读上一条",
    },
    first: { "en-US": "A new reply is ready.", "zh-CN": "新答复已完成" },
    empty: { "en-US": "No complete replies yet", "zh-CN": "还没有完整回复" },
    running: {
        "en-US": "Previous complete reply · Current turn in progress",
        "zh-CN": "上一条完整回复 · 当前轮次进行中",
    },
    latest: { "en-US": "Latest complete reply", "zh-CN": "最近一条完整回复" },
});
