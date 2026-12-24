import { messages } from "./core.js";

export const titleText = messages({
    generating: { "en-US": "Generating title", "zh-CN": "正在生成标题" },
    generatingPlaceholder: { "en-US": "Generating title…", "zh-CN": "正在生成标题…" },
    edit: { "en-US": "Edit suggested title", "zh-CN": "编辑建议标题" },
    enter: { "en-US": "Enter a session title", "zh-CN": "输入会话标题" },
    saving: { "en-US": "Saving title", "zh-CN": "正在保存标题" },
    save: { "en-US": "Save title", "zh-CN": "保存标题" },
    close: { "en-US": "Close title editor", "zh-CN": "关闭标题编辑" },
    cancel: { "en-US": "Cancel title edit", "zh-CN": "取消编辑标题" },
    shortcut: { "en-US": "{action} ({key})", "zh-CN": "{action} ({key})" },
    tooLong: {
        "en-US": "Shorten the title to {limit} characters or fewer.",
        "zh-CN": "标题过长，请精简至 {limit} 字以内。",
    },
    changed: {
        "en-US":
            "The original title changed. Copy your draft, cancel, and check the current title.",
        "zh-CN": "原标题已变化，请复制草稿后取消并重新核对。",
    },
    waiting: {
        "en-US": "Waiting for Work to confirm the new title.",
        "zh-CN": "正在等候 Work 确认改名。",
    },
    unavailable: {
        "en-US": "You can’t rename this session right now. Try again later.",
        "zh-CN": "暂时无法改名，请稍后重试。",
    },
    empty: {
        "en-US": "No clear topic emerged from the recent conversation. The title is unchanged.",
        "zh-CN": "最近对话没有明确主题，已保留原标题。",
    },
    generateTimeout: {
        "en-US": "Title generation timed out. The title is unchanged.",
        "zh-CN": "生成标题超时，已保留原标题。",
    },
    conflict: {
        "en-US": "The original title changed. Check the current title.",
        "zh-CN": "原标题已变化，请重新核对。",
    },
    saveTimeout: {
        "en-US": "The save confirmation timed out. Check the current title first.",
        "zh-CN": "保存回执超时，请先核对当前标题。",
    },
});
