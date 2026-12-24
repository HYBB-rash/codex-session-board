import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { cloudIssue, cloudRejectedPrefix } from "../wire/cloud.js";

const cloudReason = messages({
    archiveUnavailable: {
        "en-US":
            "The client’s archive action is unavailable. Open this session and use the official menu.",
        "zh-CN": "客户端归档入口不可用，请打开此会话并使用官方菜单",
    },
    archiveIdentity: {
        "en-US":
            "The client hasn’t confirmed the session identity or access permissions. Check the session in the official client.",
        "zh-CN": "客户端尚未确认会话身份或访问权限，请在官方会话中核对",
    },
    archiveAccess: {
        "en-US": "The session or its permissions changed. Sync session history and try again.",
        "zh-CN": "会话或权限已变更，请同步历史会话后重试",
    },
    owner: {
        "en-US": "Use the account that owns the session. Temporary sessions can’t be archived.",
        "zh-CN": "请使用会话所有者账号，临时会话无法归档",
    },
    locked: {
        "en-US": "The session is locked. Unlock it in the client and try again.",
        "zh-CN": "会话已锁定，请在客户端解锁后重试",
    },
    clientBusy: {
        "en-US": "The client is working on this session. Try again later.",
        "zh-CN": "客户端正在处理此会话，请稍后再试",
    },
    archiveChanged: {
        "en-US": "The session identity or access changed. Refresh and try again.",
        "zh-CN": "客户端会话身份或访问资格已变更，请刷新后重试",
    },
    nativeProject: {
        "en-US": "Change the session’s project in the client’s own menu.",
        "zh-CN": "请在客户端原生菜单中调整会话项目",
    },
    interruption: {
        "en-US": "The cause of the interruption is unconfirmed. Check this turn again.",
        "zh-CN": "本轮中断原因尚未确认，请重新核对",
    },
    operationBusy: {
        "en-US": "Another operation is in progress for this session. Try again later.",
        "zh-CN": "此会话正在处理另一项操作，请稍后重试",
    },
    titlePending: {
        "en-US": "Waiting for the client to confirm the current title",
        "zh-CN": "等待客户端确认当前标题",
    },
    nativeReadOnly: {
        "en-US": "The client has restricted edits to this session.",
        "zh-CN": "客户端已限制此会话的原生写入",
    },
    originReadOnly: {
        "en-US": "Editing isn’t supported for sessions from this source.",
        "zh-CN": "此云端会话的来源尚未支持写入",
    },
    restoreFirst: {
        "en-US": "Restore the session before editing its details.",
        "zh-CN": "请先恢复会话，再修改会话信息",
    },
    titleChanged: {
        "en-US": "The session title changed. Check the current title before submitting again.",
        "zh-CN": "会话标题已更新，请核对当前标题后重新提交",
    },
    newTurn: {
        "en-US":
            "New input or a reply arrived before submission. Check the session before archiving.",
        "zh-CN": "会话在提交前有新一轮输入或回复，请核对后再归档",
    },
    sessionChanged: {
        "en-US": "The session changed before submission. Check it before archiving.",
        "zh-CN": "会话在提交前已经变更，请核对后再归档",
    },
    archiveVersion: {
        "en-US": "The session version is missing. Refresh before archiving.",
        "zh-CN": "归档目标版本缺失，请刷新后再归档",
    },
    operationUnsupported: {
        "en-US": "The client doesn’t provide this session action.",
        "zh-CN": "客户端未提供此会话操作",
    },
    identityChanged: {
        "en-US": "The session identity changed. Refresh the board.",
        "zh-CN": "会话身份已变更，请刷新",
    },
    accessDenied: {
        "en-US": "The client rejected the action. Check your access in the official session.",
        "zh-CN": "客户端拒绝了操作，请在官方会话中核对访问权限",
    },
    archiveDenied: {
        "en-US": "The client didn’t archive this session. Check your permissions and try again.",
        "zh-CN": "客户端未归档此会话，请核对权限后重试",
    },
    archiveUndone: { "en-US": "The client undid the archive action.", "zh-CN": "客户端已撤销归档" },
    invalidArchive: { "en-US": "Invalid App cloud archive change", "zh-CN": "无效的云端归档操作" },
    invalidTurn: { "en-US": "Invalid App archive turn", "zh-CN": "无效的归档轮次" },
    invalidSidebarOwner: {
        "en-US": "Invalid sidebar archive owner",
        "zh-CN": "侧栏归档请求归属无效",
    },
    invalidSidebarTurn: { "en-US": "Invalid sidebar archive turn", "zh-CN": "侧栏归档轮次无效" },
    invalidOwner: { "en-US": "Invalid App cloud write owner", "zh-CN": "云端写入请求归属无效" },
    invalidChange: {
        "en-US": "Invalid App cloud conversation change",
        "zh-CN": "无效的云端会话操作",
    },
});

export const cloudDiagnostics = pairDiagnostics(cloudIssue, (key) => cloudReason(key));

const detail = messages({
    rejected: {
        "en-US": "The app rejected this action: {reason}",
        "zh-CN": "App 拒绝了此操作：{reason}",
    },
});

export function cloudDetail(source: string) {
    if (source.startsWith(cloudRejectedPrefix))
        return detail("rejected", { reason: source.slice(cloudRejectedPrefix.length) });
    return undefined;
}
