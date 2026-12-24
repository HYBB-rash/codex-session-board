import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { serviceHostIssue } from "../wire/serviceHost.js";

const serviceHostReason = messages({
    archiveAccount: {
        "en-US": "The Codex account changed during archiving.",
        "zh-CN": "归档期间 Codex 账号已变更",
    },
    projectInput: { "en-US": "Invalid project action parameters.", "zh-CN": "项目操作参数无效" },
    projectPending: { "en-US": "Project assignment unconfirmed", "zh-CN": "项目归属待确认" },
    offline: {
        "en-US": "The host is offline or the session list can’t be verified right now.",
        "zh-CN": "主机离线或会话目录暂不可核对",
    },
    unsupported: {
        "en-US": "This action isn’t available on this board yet.",
        "zh-CN": "当前看板尚未接入这项操作",
    },
    composer: { "en-US": "Codex hasn’t confirmed the composer.", "zh-CN": "Codex 未确认输入页" },
    projectMismatch: {
        "en-US": "The target project doesn’t match the session’s host or working directory.",
        "zh-CN": "目标项目与会话主机或工作目录不一致",
    },
    connection: {
        "en-US": "The selected Codex connection is unavailable.",
        "zh-CN": "选定的 Codex 连接不可用",
    },
    missing: {
        "en-US": "This session couldn’t be found on the board.",
        "zh-CN": "看板找不到该会话",
    },
    changed: {
        "en-US": "The shared ledger connection has changed. Check again.",
        "zh-CN": "共享账本的连接已变更，请重新核对",
    },
    unconfirmed: {
        "en-US": "The target host’s task records are unconfirmed.",
        "zh-CN": "目标主机的任务记录尚未确认",
    },
    journal: { "en-US": "Project record storage is unavailable.", "zh-CN": "项目记录存储不可用" },
    invalidHost: { "en-US": "Invalid project host.", "zh-CN": "无效的项目主机" },
    remoteRead: {
        "en-US": "Remote Control couldn’t read back the host ledger.",
        "zh-CN": "远程控制未能读回宿主账本",
    },
    account: { "en-US": "The Codex account has changed.", "zh-CN": "Codex 账号已变更" },
    readback: {
        "en-US": "The host returned different task records for the same version.",
        "zh-CN": "同版本的宿主任务读回已变更",
    },
    ssh: {
        "en-US": "The SSH and local ledgers have the same ID. Shared records are unverified.",
        "zh-CN": "SSH 账本标识与本机相同，共享记录尚未核实",
    },
    cursor: {
        "en-US": "Codex returned a duplicate page cursor.",
        "zh-CN": "Codex 返回了重复的分页游标",
    },
    directory: { "en-US": "Invalid Codex session list entry.", "zh-CN": "Codex 会话目录记录无效" },
    viewOnly: {
        "en-US": "Remote Control hasn’t verified the host ledger. View only.",
        "zh-CN": "远程控制尚未核实宿主账本，仅可查看",
    },
    activeDirectory: {
        "en-US": "The Codex session list contains invalid entries. Waiting to check again.",
        "zh-CN": "Codex 会话目录含无效记录，等待重新核对",
    },
    archives: {
        "en-US": "The Codex archive contains invalid entries. Waiting to check again.",
        "zh-CN": "Codex 归档目录含无效记录，等待重新核对",
    },
    projectCursor: { "en-US": "Duplicate project page cursor.", "zh-CN": "项目分页游标重复" },
    accountPending: {
        "en-US": "The board hasn’t read the current account yet.",
        "zh-CN": "看板尚未读取当前账号",
    },
    incomplete: {
        "en-US": "Invalid session list entry. Waiting to check again.",
        "zh-CN": "会话目录记录无效，等待重新核对",
    },
    ledger: { "en-US": "Host ledger unverified", "zh-CN": "宿主账本待核对" },
    checkingTasks: { "en-US": "Host task records unverified", "zh-CN": "宿主任务记录待核对" },
    unreadableTasks: {
        "en-US": "Host task records are temporarily unavailable.",
        "zh-CN": "宿主任务记录暂不可读取",
    },
    list: { "en-US": "Session list unverified", "zh-CN": "会话目录待核对" },
    archive: { "en-US": "Archive unverified", "zh-CN": "归档目录待核对" },
    origin: {
        "en-US": "The session source can’t be confirmed. Open it in the official app.",
        "zh-CN": "当前无法确认会话来源，请在官方客户端打开",
    },
    cache: {
        "en-US": "Only cached session data is available. Run discovery again.",
        "zh-CN": "会话目前只显示缓存，请重新发现",
    },
    route: {
        "en-US": "The host ledger hasn’t been verified through this connection.",
        "zh-CN": "此路由尚未核对宿主账本",
    },
    routeChanged: {
        "en-US": "The session connection has changed. Check again.",
        "zh-CN": "会话路由已变更，请重新核对",
    },
    writeRoute: {
        "en-US": "The session write connection belongs to a different host.",
        "zh-CN": "会话写入连接不属于当前宿主",
    },
    offlineHost: { "en-US": "The session host is offline.", "zh-CN": "会话主机当前离线" },
    boardAccount: { "en-US": "The board account has changed.", "zh-CN": "看板账号已变更" },
    scope: { "en-US": "Invalid board session scope.", "zh-CN": "看板会话范围无效" },
});

export const serviceHostDiagnostics = pairDiagnostics(serviceHostIssue, (key) =>
    serviceHostReason(key),
);
