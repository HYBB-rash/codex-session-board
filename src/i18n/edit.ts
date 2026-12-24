import { messages } from "./core.js";

export const editorText = messages({
    sticky: {
        "en-US": "Edit reason for deferring {title}",
        "zh-CN": "编辑搁置原因 · {title}",
    },
    rename: { "en-US": "Rename session", "zh-CN": "修改会话标题" },
    title: { "en-US": "Session title", "zh-CN": "会话标题" },
    editNote: { "en-US": "Edit note", "zh-CN": "编辑备注" },
    note: { "en-US": "Note (optional)", "zh-CN": "备注（可选）" },
    nextStep: { "en-US": "Write down the next step", "zh-CN": "记录下一步" },
    refresh: { "en-US": "Check again", "zh-CN": "重新核对" },
    saveNote: { "en-US": "Save note", "zh-CN": "保存备注" },
    unsaved: {
        "en-US": "Couldn’t save your changes. Your draft is still here. {detail}",
        "zh-CN": "修改未保存，草稿已保留。{detail}",
    },
});

export const editorNotice = messages({
    restoredTitle: {
        "en-US": "Your unsaved title was restored. Check it before saving.",
        "zh-CN": "已恢复未保存的标题，请核对。",
    },
    restoredNote: {
        "en-US": "Your unsaved note was restored. Check it before saving.",
        "zh-CN": "已恢复上次未保存的备注，请核对后保存。",
    },
    refreshed: {
        "en-US": "Review the latest status and note before saving.",
        "zh-CN": "已读取当前状态和备注，请核对后保存。",
    },
    keptDraft: {
        "en-US": "The status was refreshed. Review your draft before saving.",
        "zh-CN": "已读取当前状态，备注草稿已保留。请核对后保存。",
    },
    titleSaved: { "en-US": "Session title saved.", "zh-CN": "会话标题已保存。" },
});

export const editIssue = messages({
    missingCard: {
        "en-US":
            "The save response didn’t include a valid card. Refresh the board and check again.",
        "zh-CN": "保存回执缺少有效卡片，请刷新核对。",
    },
    outdated: {
        "en-US": "The save response is out of date. Check the current card.",
        "zh-CN": "收到旧保存回执，请重新核对当前卡片。",
    },
    changed: {
        "en-US": "The session status changed. Choose again.",
        "zh-CN": "会话状态已变化，请重新选择。",
    },
    resume: {
        "en-US": "Can’t resume automatic placement right now.",
        "zh-CN": "当前无法恢复自动归列",
    },
    move: {
        "en-US": "Can’t move this session to that column right now.",
        "zh-CN": "当前无法移入此状态列",
    },
    account: { "en-US": "The board account changed.", "zh-CN": "看板账号已变更" },
    deferral: {
        "en-US": "The deferral changed. Check the current session.",
        "zh-CN": "原搁置已变化，请重新核对当前会话。",
    },
    busyRename: {
        "en-US": "Another action is in progress. Try renaming the session later.",
        "zh-CN": "已有操作正在执行，请稍后改名。",
    },
    titleLength: {
        "en-US": "Enter a session title between 1 and 200 characters long.",
        "zh-CN": "请输入 1 至 200 字的会话标题",
    },
    busySave: {
        "en-US": "Another action is in progress. Try saving later.",
        "zh-CN": "已有操作正在执行，请稍后保存。",
    },
    unavailable: {
        "en-US": "You can’t edit this session. Close the editor and refresh the board.",
        "zh-CN": "当前会话无法编辑，请关闭并刷新。",
    },
    readOnly: {
        "en-US": "This session is read-only. You can’t change its status or note.",
        "zh-CN": "当前会话仅供查看，不能修改状态或备注。",
    },
});
