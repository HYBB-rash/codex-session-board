import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { authorityIssue } from "../wire/authority.js";

const authorityReason = messages({
    conflict: {
        "en-US": "The task was updated on another device. Refresh before saving.",
        "zh-CN": "任务已在另一端更新，请刷新后再保存",
    },
    localRevision: {
        "en-US": "Invalid local session or task revision.",
        "zh-CN": "本机会话或任务版本无效",
    },
    hostRevision: {
        "en-US": "Invalid host session or task revision.",
        "zh-CN": "宿主会话或任务版本无效",
    },
    ownership: {
        "en-US": "The target host’s ledger owner or operation ID doesn’t match. Check again.",
        "zh-CN": "目标主机账本归属或操作标识不符，请重新核对",
    },
    operation: {
        "en-US":
            "The task returned by the host doesn’t match the original operation for this revision. Check again.",
        "zh-CN": "同版本的宿主任务读回与原操作不符，请重新核对",
    },
    storage: {
        "en-US": "Invalid task storage ID on the target host.",
        "zh-CN": "目标主机的任务存储标识无效",
    },
    record: {
        "en-US": "Invalid task record on the target host.",
        "zh-CN": "目标主机的任务记录无效",
    },
    evidence: {
        "en-US": "The execution record doesn’t match the session, account, or host ledger.",
        "zh-CN": "执行证据与会话身份、账号或宿主账本不符",
    },
    permission: {
        "en-US": "Windows ledger permissions haven’t been verified.",
        "zh-CN": "Windows 账本没有有效的权限回执",
    },
    reconnect: {
        "en-US": "Ownership of the target host’s ledger changed. Reconnect and check again.",
        "zh-CN": "目标主机账本归属已变更，请重新连接后核对",
    },
    commit: {
        "en-US": "The target host didn’t commit the task record.",
        "zh-CN": "目标主机未提交任务记录",
    },
    account: { "en-US": "Invalid task account ID.", "zh-CN": "任务账号标识无效" },
    directory: {
        "en-US": "The target host couldn’t prepare a private task directory.",
        "zh-CN": "目标主机无法准备私有任务目录",
    },
    remote: {
        "en-US": "A Windows ledger can’t be claimed via Remote Control.",
        "zh-CN": "不能通过远程控制认领 Windows 账本",
    },
    target: { "en-US": "Invalid target task revision.", "zh-CN": "目标任务版本无效" },
    position: {
        "en-US": "The card position or input changed. Refresh and confirm again.",
        "zh-CN": "卡片位置或输入已更新，请刷新后重新确认",
    },
    readback: {
        "en-US": "The host returned different task data for the same revision. Check again.",
        "zh-CN": "同版本的宿主任务读回已变更，请重新核对",
    },
    turn: {
        "en-US":
            "The execution record for this turn doesn’t match the current session or connection.",
        "zh-CN": "本轮执行证据与当前会话或连接不符",
    },
    defer: {
        "en-US": "The reason for deferring can’t overwrite other session details.",
        "zh-CN": "搁置原因不能覆盖其他会话信息",
    },
    archiveId: { "en-US": "Invalid archive task ID.", "zh-CN": "归档任务标识无效" },
    archive: {
        "en-US": "Another device has already requested archiving. Check the result.",
        "zh-CN": "其他设备已提交归档意图，请核对实际结果",
    },
    windowsConflict: {
        "en-US": "The Windows ledger identity or revision changed. Refresh and check again.",
        "zh-CN": "Windows 账本身份或修订已变更，请刷新后重新核对",
    },
    windowsVerify: {
        "en-US":
            "Couldn’t verify the Windows ledger’s NTFS volume, owner, private permissions, or exclusive commit.",
        "zh-CN": "Windows 账本未能核验 NTFS、所有者、私有权限或排他提交",
    },
    windowsName: {
        "en-US": "Invalid Windows ledger revision name.",
        "zh-CN": "Windows 账本修订名无效",
    },
    windowsDisk: {
        "en-US": "The Windows ledger requires a verifiable local fixed drive.",
        "zh-CN": "Windows 账本需要可核验的本机固定磁盘",
    },
});

export const authorityDiagnostics = pairDiagnostics(authorityIssue, (key) => authorityReason(key));
