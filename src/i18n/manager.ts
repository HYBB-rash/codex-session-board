import { messages } from "./core.js";

export const managerText = messages({
    rename: { "en-US": "Rename", "zh-CN": "改名" },
    changeDirectory: { "en-US": "Change directory", "zh-CN": "改登记目录" },
    link: { "en-US": "Show in the native project list", "zh-CN": "显示在原生目录" },
    remove: { "en-US": "Remove", "zh-CN": "移除" },
    continue: { "en-US": "Resume sync", "zh-CN": "继续同步" },
    menu: { "en-US": "Actions for {name}", "zh-CN": "{name}的操作" },
    name: { "en-US": "Project name", "zh-CN": "项目名称" },
    existing: {
        "en-US": "Existing sessions will keep their current working directories.",
        "zh-CN": "已有会话继续使用原来的工作目录。",
    },
    primary: {
        "en-US":
            "Only the main directory will change. The other registered directories will stay the same.",
        "zh-CN": "此次更改主目录，其余登记目录保留。",
    },
    active: {
        "en-US": { one: "{count} active session", other: "{count} active sessions" },
        "zh-CN": "{count} 个活动会话",
    },
    archived: {
        "en-US": { one: "{count} archived session", other: "{count} archived sessions" },
        "zh-CN": "{count} 个已归档会话",
    },
    unknownActive: {
        "en-US": "Active session count unavailable",
        "zh-CN": "活动会话数量暂无法核对",
    },
    unknownArchived: {
        "en-US": "Archived session count unavailable",
        "zh-CN": "已归档会话数量暂无法核对",
    },
    impact: {
        "en-US":
            "Removing the project will unlink its sessions. Session history and files will be kept.",
        "zh-CN": "移除项目登记并解除会话归属，保留会话历史和文件。",
    },
    native: { "en-US": "Native project", "zh-CN": "原生项目入口" },
    select: { "en-US": "Select a project to link", "zh-CN": "请选择要关联的入口" },
    linkedRemote: {
        "en-US": "Existing sessions will still belong to the remote project after linking.",
        "zh-CN": "关联后，原有会话仍归属于远端项目。",
    },
    resume: {
        "en-US": "We’ll check the previous request and finish any remaining steps.",
        "zh-CN": "先核对原有操作，只补做尚未完成的步骤。",
    },
    add: { "en-US": "＋ New project", "zh-CN": "＋ 新建项目" },
    unverified: {
        "en-US": "Project management hasn’t been verified for this Codex build.",
        "zh-CN": "当前 Codex 构建尚未验证项目管理。",
    },
    loading: { "en-US": "Loading projects…", "zh-CN": "正在读取项目…" },
    empty: { "en-US": "No projects to show on this host.", "zh-CN": "当前主机没有可显示的项目。" },
    refresh: { "en-US": "Reload projects", "zh-CN": "重新读取项目" },
    existingPath: { "en-US": "Existing directory on this host", "zh-CN": "当前主机上的现有目录" },
    newPath: { "en-US": "New directory", "zh-CN": "新的登记目录" },
    manage: { "en-US": "Manage projects", "zh-CN": "项目管理" },
    create: { "en-US": "New project", "zh-CN": "新建项目" },
    confirm: { "en-US": "Remove project", "zh-CN": "确认移除项目" },
    linked: { "en-US": "Linked to native project", "zh-CN": "已关联原生目录" },
    unlinked: { "en-US": "No native project linked", "zh-CN": "原生目录尚未关联" },
    ambiguous: { "en-US": "Select a native project to link", "zh-CN": "请选择要关联的原生项目" },
    pending: { "en-US": "Sync pending confirmation", "zh-CN": "同步待确认" },
    invalid: { "en-US": "The project list response was invalid.", "zh-CN": "项目列表回执无效" },
    invalidAction: {
        "en-US": "Invalid response. Check the same project action again.",
        "zh-CN": "项目操作回执无效，请继续核对同一次操作。",
    },
});

export const operationText = messages({
    applied: { "en-US": "Project synced.", "zh-CN": "项目已同步。" },
    pending: { "en-US": "Sync pending confirmation.", "zh-CN": "同步待确认。" },
    conflict: {
        "en-US": "The project has changed. Review it before trying again.",
        "zh-CN": "项目已有变化，请重新核对后操作。",
    },
});
