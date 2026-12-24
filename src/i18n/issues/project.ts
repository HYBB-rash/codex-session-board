import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { projectIssue } from "../wire/project.js";

const projectReason = messages({
    ssh: {
        "en-US": "Project write support hasn’t been verified for this SSH connection.",
        "zh-CN": "当前 SSH 连接尚未确认支持项目写入",
    },
    sync: { "en-US": "Sync pending confirmation", "zh-CN": "同步待确认" },
    source: {
        "en-US": "To make project changes, connect via SSH to the same data source.",
        "zh-CN": "项目写入需要连接到同一数据源的 SSH",
    },
    linked: {
        "en-US": "This native directory is already linked to another project.",
        "zh-CN": "该原生目录已关联到其他项目",
    },
    retained: {
        "en-US":
            "The remote project or its native entry needs verification. The native entry has been kept.",
        "zh-CN": "远端项目或原生入口待核对，已保留原生登记",
    },
    name: { "en-US": "Enter a project name.", "zh-CN": "请填写项目名称" },
    directory: {
        "en-US": "Choose an existing directory on the host.",
        "zh-CN": "请选择主机上已有的目录",
    },
    absolute: {
        "en-US": "Use an absolute path on the target host for the working directory.",
        "zh-CN": "工作目录必须是目标主机上的绝对路径",
    },
    duplicate: {
        "en-US": "This working directory is already registered with the project.",
        "zh-CN": "该工作目录已登记在这个项目中",
    },
    pending: { "en-US": "An earlier action is awaiting confirmation.", "zh-CN": "已有操作待核对" },
    select: { "en-US": "Confirm which native project to link.", "zh-CN": "请确认要关联的原生项目" },
    catalog: {
        "en-US": "The native project list is unavailable in this window.",
        "zh-CN": "当前窗口的原生项目目录不可用",
    },
    listChanged: {
        "en-US": "The project list changed. Refresh and try again.",
        "zh-CN": "项目列表已变更，请刷新后重试",
    },
    removeChanged: {
        "en-US": "The project changed. Refresh and confirm removal again.",
        "zh-CN": "项目已变更，请刷新并重新确认移除",
    },
    confirm: { "en-US": "Confirm project removal again.", "zh-CN": "请重新确认移除项目" },
    counts: {
        "en-US": "The number of sessions in this project changed. Confirm removal again.",
        "zh-CN": "会话归属数量已变更，请重新确认移除",
    },
    host: {
        "en-US": "The target host hasn’t confirmed support for creating projects.",
        "zh-CN": "目标主机尚未确认可以新建项目",
    },
    create: {
        "en-US": "This version of Codex Desktop can’t create native projects.",
        "zh-CN": "当前桌面版本未提供原生项目新建",
    },
    actions: {
        "en-US": "The project or its available actions changed. Refresh to continue.",
        "zh-CN": "项目或可用动作已变更，请刷新",
    },
    target: {
        "en-US": "The target project changed. Refresh to continue.",
        "zh-CN": "目标项目已变更，请刷新",
    },
    another: {
        "en-US": "A project is already registered in this directory. Choose a different directory.",
        "zh-CN": "该目录已有项目登记，请选择其他目录",
    },
    useExisting: {
        "en-US": "A project is already registered in this directory. Use the existing project.",
        "zh-CN": "该目录已有项目登记，请使用现有项目",
    },
    nativeDuplicate: {
        "en-US": "Multiple native projects have the same path.",
        "zh-CN": "原生目录出现多个相同路径的项目",
    },
    nativeChanged: {
        "en-US": "The native project list changed. Check the records on both sides.",
        "zh-CN": "原生项目目录已变更，请核对两侧记录",
    },
    consent: {
        "en-US": "Directory access wasn’t granted. The project wasn’t saved.",
        "zh-CN": "目录授权未完成，项目没有保存",
    },
    nativePending: {
        "en-US": "The native directory change hasn’t been confirmed.",
        "zh-CN": "尚未确认原生目录变更",
    },
    hostDuplicate: {
        "en-US": "Multiple projects on the target host have the same name and directory.",
        "zh-CN": "目标主机出现多个同名同目录项目",
    },
    targetPending: {
        "en-US": "Changes to the target project haven’t been confirmed.",
        "zh-CN": "尚未确认目标项目变更",
    },
    concurrent: {
        "en-US": "Another window changed the target project. Confirm again.",
        "zh-CN": "目标项目已由其他窗口修改，请重新确认",
    },
    verify: {
        "en-US": "The target project changed. Confirm again.",
        "zh-CN": "目标项目已变更，请重新确认",
    },
    reconnect: { "en-US": "Reconnect to the project’s host.", "zh-CN": "请重新连接项目所属主机" },
    undo: {
        "en-US": "Removal was undone in the native Codex project list.",
        "zh-CN": "已在 Codex 原生目录撤销移除",
    },
    disabled: {
        "en-US": "Project management is disabled in the current configuration.",
        "zh-CN": "当前配置尚未启用项目管理",
    },
    operation: { "en-US": "Invalid project operation ID.", "zh-CN": "项目操作 ID 无效" },
    changed: { "en-US": "The action changed. Refresh to continue.", "zh-CN": "操作已变更，请刷新" },
    busy: {
        "en-US": "An action for this project or directory is already awaiting confirmation.",
        "zh-CN": "该项目或目录已有操作待核对",
    },
    registration: { "en-US": "The native project entry is missing.", "zh-CN": "缺少原生项目登记" },
    catalogReceipt: {
        "en-US": "The native project list returned an invalid response.",
        "zh-CN": "原生项目目录回执无效",
    },
    unsupported: {
        "en-US": "This version of Codex Desktop doesn’t support this native project action.",
        "zh-CN": "当前桌面版本未提供此原生项目操作",
    },
    actionReceipt: {
        "en-US": "The native project action returned an invalid response.",
        "zh-CN": "原生项目操作回执无效",
    },
    identity: {
        "en-US": "The target project’s identity hasn’t been confirmed.",
        "zh-CN": "目标项目身份未确认",
    },
    write: {
        "en-US": "Invalid write operation for the target project.",
        "zh-CN": "目标项目写操作无效",
    },
    mapping: { "en-US": "Invalid native project mapping.", "zh-CN": "原生项目映射无效" },
    state: { "en-US": "Invalid native project state.", "zh-CN": "原生项目状态无效" },
    membership: {
        "en-US": "Invalid native session project assignment.",
        "zh-CN": "原生会话项目归属无效",
    },
    lookup: {
        "en-US": "Couldn’t verify the native project mapping.",
        "zh-CN": "无法核对原生项目映射",
    },
    membershipReceipt: {
        "en-US": "Invalid response for the native project assignment.",
        "zh-CN": "原生项目归属回执无效",
    },
});

export const projectDiagnostics = pairDiagnostics(projectIssue, (key) => projectReason(key));
