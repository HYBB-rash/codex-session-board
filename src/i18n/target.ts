import { messages } from "./core.js";

export const targetText = messages({
    assign: {
        "en-US": "Confirm the project for this new session",
        "zh-CN": "确认新会话的项目归属",
    },
    to: { "en-US": "Assign to project", "zh-CN": "归入项目" },
    target: { "en-US": "Target project", "zh-CN": "目标项目" },
    place: { "en-US": "Choose a destination", "zh-CN": "选择目标位置" },
    check: {
        "en-US":
            "Check that this is the session where you just sent your first message. Assigning a project sends no messages. If it fails, you can retry with the same session.",
        "zh-CN":
            "请核对这是你刚发送第一句话的会话。这里只登记项目，不发送消息；失败后仍处理同一会话。",
    },
    confirm: { "en-US": "Assign to project", "zh-CN": "确认归入项目" },
    location: { "en-US": "Choose a location for the new session", "zh-CN": "选择新会话的位置" },
    type: { "en-US": "Session type", "zh-CN": "会话类型" },
    openIn: { "en-US": "Open the new session in this project", "zh-CN": "在这个项目中打开新会话" },
    open: { "en-US": "Open new session", "zh-CN": "打开新会话" },
    review: { "en-US": "Check whether the session was created", "zh-CN": "核对新建结果" },
    retryHelp: {
        "en-US":
            "Check Codex for a new session first. Retrying continues the original request. Starting over keeps any session already created.",
        "zh-CN":
            "请先在客户端检查是否已经出现新会话。重试会继续处理同一次新建；重新新建会保留此前可能已经创建的会话。",
    },
    later: { "en-US": "Later", "zh-CN": "稍后处理" },
    retry: { "en-US": "Retry opening", "zh-CN": "重试打开" },
    restart: { "en-US": "I’ve checked, start over", "zh-CN": "已核对，重新新建" },
    removed: {
        "en-US": "This host has been removed. You can’t start a session here.",
        "zh-CN": "这台主机已移除，不能在这里新建会话。",
    },
    unavailable: {
        "en-US":
            "You can’t start a session in this project right now. Refresh and check the target host.",
        "zh-CN": "当前项目暂不可新建，请刷新并核对目标主机。",
    },
    codex: {
        "en-US":
            "Check the host and directory in the Codex composer. The session starts when you send your first message.",
        "zh-CN": "打开原生输入页后核对主机和目录。由你发送第一句话，才会创建会话。",
    },
    work: {
        "en-US": "Send your first message in the composer to start the session.",
        "zh-CN": "在原生输入页发送第一句话后创建会话。",
    },
    unsupported: {
        "en-US":
            "No project on this host supports starting a new session. You can still view existing projects and sessions.",
        "zh-CN": "此主机没有支持新建会话的项目。已有项目与会话仍可查看。",
    },
    existing: {
        "en-US": "Use a project registered in Codex. No message will be sent.",
        "zh-CN": "使用客户端中已登记的项目。不会发送输入。",
    },
    local: { "en-US": "Default workspace on this device", "zh-CN": "本机默认工作区" },
    choose: {
        "en-US": "You can’t start a session in this project right now. Choose another location.",
        "zh-CN": "当前项目暂时无法新建会话，请另选一个位置。",
    },
    defaultWorkspace: { "en-US": "Default workspace", "zh-CN": "默认工作区" },
    refresh: {
        "en-US": "This project is unavailable. Refresh and choose again.",
        "zh-CN": "项目暂不可用，请刷新后重新选择。",
    },
    failed: {
        "en-US": "The composer hasn’t opened. Try again.",
        "zh-CN": "原生输入页尚未打开，请重试。",
    },
    incomplete: {
        "en-US":
            "The session hasn’t opened yet. Check Codex and the destination, then try again. {message}",
        "zh-CN": "新建尚未完成，请核对客户端和目标后重试。{message}",
    },
    register: {
        "en-US":
            "Confirm the destination folder in Codex. If the composer doesn’t open after registration, reopen the same project from the board.",
        "zh-CN": "请在 Codex 确认目标目录。登记后若未进入输入页，回到看板重新打开同一项目。",
    },
    remote: {
        "en-US":
            "Requested the remote composer. Check the host and directory. The session starts when you send your first message. Refresh the board to confirm its project.",
        "zh-CN":
            "已请求打开远程原生输入页。请核对主机和目录，发送第一句话后才会创建会话；回到看板刷新可确认项目归属。",
    },
    requested: {
        "en-US": "Asked Codex to open a new session.",
        "zh-CN": "已发送新建会话页面打开请求。",
    },
    host: {
        "en-US": "The target host is unavailable. Choose another host.",
        "zh-CN": "目标主机暂不可用，请重新选择。",
    },
    disabled: {
        "en-US": "Work sessions are disabled for this workspace.",
        "zh-CN": "当前工作区未启用 Work 会话。",
    },
    project: {
        "en-US": "This ChatGPT project is no longer available. Choose another project.",
        "zh-CN": "ChatGPT 项目已不可用，请重新选择。",
    },
    assigned: { "en-US": "Project assigned", "zh-CN": "已分配项目" },
});
