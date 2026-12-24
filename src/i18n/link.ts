import { messages } from "./core.js";

export const linkText = messages({
    done: { "en-US": "Copied", "zh-CN": "已复制" },
    offline: { "en-US": "The remote host is disconnected", "zh-CN": "远程主机已断线" },
    copied: { "en-US": "Session link copied", "zh-CN": "已复制会话链接" },
    copy: { "en-US": "Copy session link", "zh-CN": "复制会话链接" },
    unavailable: { "en-US": "This session can’t be opened right now", "zh-CN": "会话暂不可打开" },
    failed: { "en-US": "Couldn’t copy to the clipboard", "zh-CN": "无法写入剪贴板" },
    help: {
        "en-US": "The link is selected. Press Ctrl+C or ⌘+C to copy it.",
        "zh-CN": "链接已选中，可按 Ctrl+C 或 ⌘+C 手动复制。",
    },
    label: { "en-US": "Session link", "zh-CN": "会话链接" },
});
