import { messages } from "./core.js";

export const boardText = messages({
    back: { "en-US": "Back to all sessions", "zh-CN": "返回全部会话" },
    close: { "en-US": "Close board", "zh-CN": "关闭看板" },
    refresh: { "en-US": "Refresh sessions", "zh-CN": "刷新会话" },
    update: { "en-US": "Update", "zh-CN": "更新" },
    install: { "en-US": "Install app", "zh-CN": "安装应用" },
    draft: {
        "en-US": "Open a new session without sending a message",
        "zh-CN": "打开新建会话页，不发送输入",
    },
    create: { "en-US": "＋ New session", "zh-CN": "＋ 新建会话" },
    sidebar: { "en-US": "Back to task sidebar", "zh-CN": "返回任务侧栏" },
    help: { "en-US": "Board help", "zh-CN": "看板帮助" },
    working: { "en-US": "The agent is working.", "zh-CN": "Agent 正在工作。" },
    hide: {
        "en-US": "The agent is working. You can hide this column in View.",
        "zh-CN": "Agent 正在工作。可在「视图」里隐藏这一列。",
    },
    review: {
        "en-US":
            "Check the result. Reply to request changes, then archive the session once you’re satisfied.",
        "zh-CN": "检查结果。需要修改就回复，验收后再归档。",
    },
    inspect: {
        "en-US":
            "Open the card to check the result. Reply in Codex to request changes, then archive the session once you’re satisfied.",
        "zh-CN": "点开卡片查看结果。需要修改可回到客户端回复，验收后再归档。",
    },
    defer: {
        "en-US": "Drag a session here to revisit it later. Adding a sticky note is optional.",
        "zh-CN": "想晚点再看，拖到这里就好。便签可以留空。",
    },
    block: {
        "en-US":
            "Open the session to provide more information, approve an action, or see what went wrong.",
        "zh-CN": "打开会话，补充信息、确认操作或查看出错原因。",
    },
    connection: { "en-US": "Connection help", "zh-CN": "连接帮助" },
    missing: {
        "en-US":
            "The session is unavailable or the filters can’t be changed. Refresh the board and try again.",
        "zh-CN": "当前看板没有此会话，或无法修改筛选。可刷新后再定位。",
    },
    unmounted: { "en-US": "The board page or editor is missing.", "zh-CN": "缺少看板页面或编辑器" },
});
