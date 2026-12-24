import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { cloudCatalogCounts, cloudIssue, cloudRejectedPrefix } from "../wire/cloud.js";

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
    turnHint: { "en-US": "Invalid App cloud turn hint", "zh-CN": "无效的云端轮次提示" },
    archiveVisit: { "en-US": "Invalid archive visit", "zh-CN": "归档访问已失效" },
    sidebarChange: { "en-US": "Invalid sidebar archive operation", "zh-CN": "无效的侧栏归档操作" },
    invalidOrigin: {
        "en-US": "Invalid App cloud conversation origin",
        "zh-CN": "无效的云端会话来源",
    },
    observer: { "en-US": "Invalid App cloud observer", "zh-CN": "无效的云端会话订阅" },
    invalidId: { "en-US": "Invalid App cloud conversation ID", "zh-CN": "无效的云端会话 ID" },
    invalidRoute: { "en-US": "Invalid App cloud navigation", "zh-CN": "无效的云端会话跳转" },
    invalidDraft: { "en-US": "Invalid App cloud draft ID", "zh-CN": "无效的云端草稿 ID" },
    routeUnavailable: {
        "en-US": "The client can’t open session links right now.",
        "zh-CN": "客户端会话路由不可用",
    },
    routeMismatch: { "en-US": "Invalid cloud session route.", "zh-CN": "App 云端会话路由无效" },
    undoPending: {
        "en-US": "Checking the session after undo",
        "zh-CN": "正在核对撤销后的会话状态",
    },
    nativeOnly: {
        "en-US": "Use the client’s own menu for this action.",
        "zh-CN": "此操作请使用客户端原生菜单",
    },
    draftDestination: {
        "en-US": "Invalid destination for the new cloud session.",
        "zh-CN": "云端会话的新建位置无效",
    },
    draftExpired: {
        "en-US": "The request to start a cloud session has expired.",
        "zh-CN": "云端看板的新建请求已失效",
    },
    draftUnavailable: {
        "en-US": "The cloud board is disabled or the workspace changed.",
        "zh-CN": "云端看板已停用或工作区已变更",
    },
    composerMissing: {
        "en-US": "This client build can’t open the cloud session composer.",
        "zh-CN": "此 App 构建未提供云端输入页入口",
    },
    draftClosed: {
        "en-US": "The original board’s new session window has closed.",
        "zh-CN": "原看板的新建会话浮层已关闭",
    },
    modelUnavailable: {
        "en-US":
            "Can’t verify the current Work mode. Choose a model on the official new session page or try again later.",
        "zh-CN": "无法核对当前 Work 模式，请在官方新建页面选择模型或稍后重试",
    },
    invalidActions: {
        "en-US": "The client’s session controls are unavailable.",
        "zh-CN": "客户端会话操作接口异常",
    },
    originMissing: { "en-US": "Invalid cloud session source.", "zh-CN": "App 云端会话来源无效" },
    incompleteReply: {
        "en-US": "The client returned incomplete cloud session details.",
        "zh-CN": "App 云端会话回执不完整",
    },
    projectId: { "en-US": "Invalid cloud Gizmo ID.", "zh-CN": "App 云端 Gizmo ID 无效" },
    expiredEvidence: {
        "en-US": "The current turn couldn’t be verified in the client. Check this session again.",
        "zh-CN": "云端会话缺少当前原生轮次证据，请重新核对",
    },
    missingRecord: {
        "en-US": "The client didn’t return a verifiable session record.",
        "zh-CN": "App 未返回可核对的会话记录",
    },
    approval: { "en-US": "Waiting for your approval", "zh-CN": "等待你批准" },
    answer: { "en-US": "Waiting for your reply", "zh-CN": "等待你回复" },
    stopped: { "en-US": "You stopped this turn.", "zh-CN": "已确认你停止了本轮执行。" },
    finished: {
        "en-US": "This turn has ended. Review the result.",
        "zh-CN": "本轮执行已结束，等待你审阅结果。",
    },
    catalogUnavailable: { "en-US": "Can’t verify the local catalog.", "zh-CN": "无法核对本机目录" },
    catalogVersion: { "en-US": "Invalid local catalog version.", "zh-CN": "本机目录版本无效" },
    catalogLimit: {
        "en-US": "The local catalog reached its page limit.",
        "zh-CN": "本机目录达到分页上限",
    },
    catalogRead: {
        "en-US": "Couldn’t read a page of the local catalog.",
        "zh-CN": "本机目录分页读取失败",
    },
    catalogPage: { "en-US": "Invalid page in the local catalog.", "zh-CN": "本机目录分页无效" },
    catalogCursor: { "en-US": "Invalid cursor in the local catalog.", "zh-CN": "本机目录游标无效" },
    catalogUnstable: {
        "en-US": "The local catalog keeps changing. Waiting to check again.",
        "zh-CN": "本机目录持续变化，等待重新核对",
    },
    catalogUnknown: {
        "en-US": "Can’t verify the local catalog version.",
        "zh-CN": "无法核对本机目录版本",
    },
    catalogIncomplete: {
        "en-US": "The client is still syncing the local catalog.",
        "zh-CN": "客户端尚未完成本机目录同步",
    },
    clientPending: {
        "en-US":
            "Waiting for the client to load the latest turn. It will be checked automatically.",
        "zh-CN": "等待客户端加载最新一轮，加载后将自动核对",
    },
    directoryPending: {
        "en-US": "The client’s session catalog isn’t ready yet.",
        "zh-CN": "客户端会话目录尚未就绪",
    },
    localPending: {
        "en-US": "The local catalog isn’t ready yet. Showing only synced sessions.",
        "zh-CN": "客户端本机目录尚未就绪，仅显示已同步的会话",
    },
    originChanged: {
        "en-US": "The session source changed in the client. Refresh and check again.",
        "zh-CN": "客户端会话来源已变更，请刷新后重新核对",
    },
    missingTranscript: {
        "en-US": "The client hasn’t loaded the contents of this archived session yet.",
        "zh-CN": "客户端尚未加载此归档会话的正文",
    },
    projectCursor: {
        "en-US": "The project catalog cursor is missing or hasn’t advanced.",
        "zh-CN": "项目目录游标未推进或缺失",
    },
    historyIncomplete: {
        "en-US": "Session history returned an incomplete page.",
        "zh-CN": "历史会话分页不完整",
    },
    directoryPage: {
        "en-US": "The client didn’t return a valid catalog page.",
        "zh-CN": "客户端未返回有效目录页",
    },
    directoryWorkspace: {
        "en-US": "This catalog belongs to another workspace.",
        "zh-CN": "目录所属工作区不符",
    },
    offline: { "en-US": "The client is offline.", "zh-CN": "客户端已离线" },
    historyUnavailable: {
        "en-US": "This client can’t read session history.",
        "zh-CN": "此客户端未提供历史目录读取能力",
    },
    syncRateLimited: {
        "en-US": "429 The client has reached its rate limit. Resume syncing later.",
        "zh-CN": "429 客户端已限流，请稍后继续同步",
    },
    syncAborted: { "en-US": "Sync stopped.", "zh-CN": "同步已停止" },
    rateLimit: {
        "en-US": "The app reached its cloud read limit. It will check again automatically.",
        "zh-CN": "App 云端读取限流，稍后自动核对",
    },
    statusUnknown: {
        "en-US": "The status of some cloud sessions is temporarily unavailable.",
        "zh-CN": "部分云端会话状态暂不可读",
    },
    workspaceChanges: {
        "en-US": "Cloud workspace settings changed.",
        "zh-CN": "云端工作区设置已变更",
    },
    directoryChanged: {
        "en-US": "The cloud session catalog changed.",
        "zh-CN": "云端会话目录已变更",
    },
    originEvidence: {
        "en-US": "The client didn’t provide the session source.",
        "zh-CN": "客户端会话缺少来源依据",
    },
    catalogSnapshot: { "en-US": "Invalid cloud catalog snapshot.", "zh-CN": "云端目录快照无效" },
    snapshotProject: {
        "en-US": "Invalid project in the cloud catalog snapshot.",
        "zh-CN": "云端目录快照的项目无效",
    },
    snapshotDuplicate: {
        "en-US": "The cloud catalog snapshot contains duplicate IDs.",
        "zh-CN": "云端目录快照含重复 ID",
    },
    invalidConflict: {
        "en-US": "Invalid conflict record in the cloud catalog.",
        "zh-CN": "云端目录冲突记录无效",
    },
    clientSnapshot: { "en-US": "Invalid client catalog snapshot.", "zh-CN": "客户端目录快照无效" },
    clientIdentity: {
        "en-US": "Invalid entry ID in the client catalog.",
        "zh-CN": "客户端目录身份无效",
    },
    withdrawals: {
        "en-US": "Invalid access revocation record in the catalog.",
        "zh-CN": "目录撤回记录无效",
    },
    invalidWorkspace: { "en-US": "Invalid cloud workspace.", "zh-CN": "无效的云端工作区" },
    damagedCatalog: {
        "en-US": "This workspace’s local catalog is damaged. Restore it from a backup.",
        "zh-CN": "当前工作区的本机目录损坏，请从备份恢复",
    },
    catalogWorker: {
        "en-US": "Invalid cloud catalogue storage worker",
        "zh-CN": "无效的云端目录存储进程",
    },
    writeWorker: {
        "en-US": "Invalid cloud write storage worker",
        "zh-CN": "无效的云端写入存储进程",
    },
    writeOwner: {
        "en-US": "Can’t verify the identity of the cloud write process.",
        "zh-CN": "无法验证云端写入进程身份",
    },
    disabled: {
        "en-US": "The cloud board is disabled for this workspace.",
        "zh-CN": "此工作区的云端看板已停用",
    },
    workspaceMissing: {
        "en-US": "The app’s workspace is unavailable.",
        "zh-CN": "App 工作区不可用",
    },
    workspaceChanged: { "en-US": "The app’s workspace changed.", "zh-CN": "App 工作区已变更" },
    rowChanged: { "en-US": "The session changed in the client.", "zh-CN": "客户端会话已变更" },
    undoUnconfirmed: {
        "en-US": "The client’s undo action hasn’t been verified yet.",
        "zh-CN": "客户端撤销仍待核对",
    },
    accessChanged: { "en-US": "Workspace access changed.", "zh-CN": "工作区访问已变更" },
    withdrawn: {
        "en-US": "Access to this session has been revoked.",
        "zh-CN": "当前会话访问已撤回",
    },
    identityPending: {
        "en-US": "Session identity is awaiting verification.",
        "zh-CN": "会话身份待核对",
    },
    archived: {
        "en-US": "The session has been archived. Refresh and try again.",
        "zh-CN": "会话已归档，请刷新后重试",
    },
    sessionOrigin: { "en-US": "The session source changed.", "zh-CN": "会话来源已变更" },
    archivePending: {
        "en-US": "Cloud session archiving needs verification. Refresh and try again.",
        "zh-CN": "云端会话归档待核对，请刷新后重试",
    },
    clientOrigin: {
        "en-US": "The session source changed in the client.",
        "zh-CN": "客户端会话来源已变更",
    },
    archiveRecheck: {
        "en-US": "The session changed. Refresh and confirm archiving again.",
        "zh-CN": "会话已变更，请刷新后重新确认归档",
    },
    windowMissing: {
        "en-US": "The current client window is unavailable.",
        "zh-CN": "缺少当前客户端窗口",
    },
    invalidSync: { "en-US": "Invalid sync request.", "zh-CN": "同步请求无效" },
    turnEvidence: {
        "en-US": "The client hasn’t provided evidence of the current cloud session turn.",
        "zh-CN": "云端会话缺少当前原生轮次证据",
    },
    workspaceSettings: {
        "en-US": "Invalid cloud workspace settings.",
        "zh-CN": "云端工作区设置无效",
    },
    nativeOrigin: {
        "en-US": "The session source changed in the client. Check again.",
        "zh-CN": "原生会话来源已变更，请重新核对",
    },
    evidenceUnavailable: {
        "en-US": "The client’s turn evidence can’t be used for this action.",
        "zh-CN": "此原生轮次证据无法用于当前操作",
    },
});

export const cloudDiagnostics = pairDiagnostics(cloudIssue, (key) => cloudReason(key));

const detail = messages({
    pending: {
        "en-US": {
            one: "Waiting to recheck {count} session in the local catalog.",
            other: "Waiting to recheck {count} sessions in the local catalog.",
        },
        "zh-CN": "本机目录有 {count} 条会话等待重新核对",
    },
    skipped: {
        "en-US": {
            one: "Skipped {count} local catalog entry with an invalid identity.",
            other: "Skipped {count} local catalog entries with invalid identities.",
        },
        "zh-CN": "已跳过 {count} 条身份无效的本机目录记录",
    },
    conflicts: {
        "en-US": {
            one: "Waiting to recheck {count} conflicting session in the local catalog.",
            other: "Waiting to recheck {count} conflicting sessions in the local catalog.",
        },
        "zh-CN": "本机目录有 {count} 条会话信息冲突，等待重新核对",
    },
    rejected: {
        "en-US": "The app rejected this action: {reason}",
        "zh-CN": "App 拒绝了此操作：{reason}",
    },
});

export function cloudDetail(source: string) {
    if (source.startsWith(cloudRejectedPrefix))
        return detail("rejected", { reason: source.slice(cloudRejectedPrefix.length) });
    const count = Number(source.match(/\d+/)?.[0]);
    if (Number.isSafeInteger(count)) {
        for (const key of ["pending", "skipped", "conflicts"] as const)
            if (source === cloudCatalogCounts[key](count)) return detail(key, { count });
    }
    return undefined;
}
