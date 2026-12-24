import { messages } from "./core.js";

export const connectionText = messages({
    sync: { "en-US": "Connections and sync", "zh-CN": "连接与同步" },
    details: { "en-US": "Connection details", "zh-CN": "连接详情" },
    settings: { "en-US": "Remote connection settings", "zh-CN": "远程连接设置" },
    partial: { "en-US": "Some sessions haven’t loaded", "zh-CN": "部分会话尚未读取" },
    progress: {
        "en-US": {
            one: "{count} session loaded · {message}",
            other: "{count} sessions loaded · {message}",
        },
        "zh-CN": "已获取 {count} 条 · {message}",
    },
    restart: { "en-US": "Sync from the beginning", "zh-CN": "从头同步" },
    manage: {
        "en-US": "Manage this workspace’s sessions on the board",
        "zh-CN": "在看板中管理此工作区的会话",
    },
    last: {
        "en-US": {
            one: "Last sync loaded {count} session · View details",
            other: "Last sync loaded {count} sessions · View details",
        },
        "zh-CN": "上次同步获取 {count} 条 · 查看详情",
    },
    scope: { "en-US": "What syncs and where it’s stored", "zh-CN": "同步范围与保存位置" },
    content: {
        "en-US":
            "Manual sync reads the session list, archives, and projects in this workspace. Conversation contents stay unloaded.",
        "zh-CN": "手动同步只读取当前工作区的会话列表、归档和项目，不加载会话正文。",
    },
    local: {
        "en-US":
            "Management status is stored locally. You can move cards and edit notes while execution status is unconfirmed. Use the session menu in Codex to change the project.",
        "zh-CN":
            "管理状态保存在本机。执行状态尚未确认时，仍可移动卡片和编辑备注。要调整所属项目，请使用客户端的会话菜单。",
    },
    checking: { "en-US": "Checking…", "zh-CN": "检查中…" },
    again: { "en-US": "Check again", "zh-CN": "重新检查" },
    stale: { "en-US": "Sessions out of date?", "zh-CN": "会话没有更新？" },
    first: {
        "en-US":
            "Select “Check connection again”. If sessions are still out of date, check the source below.",
        "zh-CN": "先点「重新检查连接」。如果会话仍未更新，请按来源排查。",
    },
    remote: { "en-US": "Remote host", "zh-CN": "远程主机" },
    verify: {
        "en-US": "Confirm you can reach the host, then check remote connection settings in Codex.",
        "zh-CN": "确认可以连接到这台主机，再检查 Codex 的远程连接设置。",
    },
    account: {
        "en-US": "Check that you’re using the right account and workspace.",
        "zh-CN": "确认账号和工作区是否正确。",
    },
    history: {
        "en-US":
            "Check that you’re using the right account and workspace. To find older sessions, sync history manually in “Connections and sync”.",
        "zh-CN":
            "确认账号和工作区是否正确。查找更早的会话时，可在「连接与同步」中手动同步历史会话。",
    },
    thisDevice: { "en-US": "Codex on this device", "zh-CN": "本机 Codex" },
    restartHelp: {
        "en-US":
            "Make sure Codex is running. Before restarting, save your drafts and notes and wait for tasks to finish. Quit from the menu or system tray. Closing the window alone may leave Codex running.",
        "zh-CN":
            "确认 Codex 正在运行。若需要重启，请先保存输入和备注，等任务结束后再从菜单或系统托盘退出，以免中断执行。仅关闭窗口可能不会退出 Codex。",
    },
    pending: { "en-US": "Checking connection…", "zh-CN": "正在检查连接…" },
    recheck: { "en-US": "Check connection again", "zh-CN": "重新检查连接" },
    read: { "en-US": "Loading…", "zh-CN": "正在读取…" },
    workPartial: { "en-US": "Some Work sessions haven’t loaded", "zh-CN": "部分 Work 会话未读取" },
    running: { "en-US": "Syncing", "zh-CN": "同步中" },
    paused: { "en-US": "Sync paused", "zh-CN": "同步已暂停" },
    loading: { "en-US": "Loading Work sessions", "zh-CN": "正在加载 Work 会话" },
    stop: { "en-US": "Stop sync", "zh-CN": "停止同步" },
    resume: { "en-US": "Resume sync", "zh-CN": "继续同步" },
    start: { "en-US": "Sync history", "zh-CN": "同步历史会话" },
    purpose: {
        "en-US":
            "Load this workspace’s Work session list, archives, and projects without opening conversations",
        "zh-CN": "读取当前工作区的 Work 会话、归档和项目目录，不加载正文",
    },
});
