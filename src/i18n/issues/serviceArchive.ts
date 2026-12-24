import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { serviceArchiveIssue } from "../wire/serviceArchive.js";

const serviceArchiveReason = messages({
    moveSections: {
        "en-US":
            "The old archive section or the review section is missing, duplicated, or could not be verified.",
        "zh-CN": "旧「待归档」或目标「待审阅」分区缺失、重名或无法核对",
    },
    moveLocked: {
        "en-US": "This card is already assigned elsewhere or is currently read-only.",
        "zh-CN": "该卡片已有其他位置或当前只读",
    },
    moveChanged: {
        "en-US": "The native sections have changed since migration began.",
        "zh-CN": "迁移开始后，原生分区已变更",
    },
    moveConflict: { "en-US": "This card has moved elsewhere.", "zh-CN": "卡片已移到其他位置" },
    pending: {
        "en-US":
            "The host hasn’t confirmed the archive yet. Verification will resume when you reopen or reconnect.",
        "zh-CN": "宿主尚未确认归档，重开或重连后会继续核对",
    },
    connection: {
        "en-US": "The connection changed during the archive check.",
        "zh-CN": "归档核对期间连接已变更",
    },
    updating: {
        "en-US": "The card is being updated. Try again shortly.",
        "zh-CN": "卡片正在更新，请稍后重试",
    },
    updated: {
        "en-US": "The session has been updated. Check again.",
        "zh-CN": "会话已更新，请重新核对",
    },
    confirmation: {
        "en-US":
            "The official confirmation couldn’t be verified. Archive the session in the official app.",
        "zh-CN": "无法核实官方确认，请在客户端归档",
    },
    archived: {
        "en-US": "The host confirmed this session is already archived.",
        "zh-CN": "宿主已确认此会话已归档",
    },
    unconfirmed: {
        "en-US": "The host hasn’t confirmed that this session can be archived.",
        "zh-CN": "宿主尚未确认此会话可归档",
    },
    target: {
        "en-US": "The archive target has changed. Refresh and confirm again.",
        "zh-CN": "归档目标已变化，请刷新后重新确认",
    },
    card: {
        "en-US": "The card status or input has changed. Refresh and try again.",
        "zh-CN": "卡片状态或输入已更新，请刷新后重试",
    },
    before: {
        "en-US": "The session changed before archiving. Check again.",
        "zh-CN": "会话在归档前已变更，请重新核对",
    },
    state: {
        "en-US": "The card status, position, or input has changed. Refresh and try again.",
        "zh-CN": "卡片状态、位置或输入已更新，请刷新后重试",
    },
    latest: {
        "en-US": "The latest turn changed during the archive check.",
        "zh-CN": "归档核对期间最新轮次已变更",
    },
    changed: {
        "en-US": "The session changed during the archive check. Review it and try again.",
        "zh-CN": "归档核对期间会话发生了变化，请核对后重试",
    },
    position: {
        "en-US": "The session moved during the archive check.",
        "zh-CN": "归档核对期间会话位置已变更",
    },
    during: { "en-US": "The session changed during archiving.", "zh-CN": "归档期间会话已变更" },
    snapshot: {
        "en-US": "The archive snapshot has expired. Check again.",
        "zh-CN": "原归档快照已失效，请重新核对",
    },
    newTurn: {
        "en-US": "A newer turn is available. Review it before archiving.",
        "zh-CN": "出现了更新的轮次，请核对后再归档",
    },
    newInput: {
        "en-US": "Input was added or changed in the latest turn. Review it before archiving.",
        "zh-CN": "最新轮次增加或修改了输入，请核对后再归档",
    },
    native: {
        "en-US": "The native action hasn’t been verified yet.",
        "zh-CN": "原生操作结果待核对",
    },
    approval: { "en-US": "Native action confirmation missing.", "zh-CN": "缺少原生操作确认" },
    unknown: {
        "en-US": "The current list doesn’t confirm that this session is archived.",
        "zh-CN": "当前目录未确认此会话已归档",
    },
    stillArchived: {
        "en-US": "The host hasn’t confirmed that this session is still archived.",
        "zh-CN": "宿主未确认此会话仍在归档中",
    },
    reservation: {
        "en-US": "The restore record has changed. Refresh and try again.",
        "zh-CN": "恢复登记已变更，请刷新后重试",
    },
    restorePending: {
        "en-US": "The host hasn’t confirmed the restore. Reconnect and check again.",
        "zh-CN": "宿主尚未确认恢复，重新连接后可以再次核对",
    },
    active: {
        "en-US": "The host hasn’t confirmed that the session is back in the active list.",
        "zh-CN": "宿主尚未确认会话回到活动目录",
    },
    restoring: { "en-US": "Restoring session", "zh-CN": "会话正在恢复" },
    readOnly: {
        "en-US": "This session is read-only and can’t be restored.",
        "zh-CN": "此会话当前只读，无法恢复",
    },
    batch: { "en-US": "Missing archive batch or session ID.", "zh-CN": "缺少归档批次或会话 ID" },
    incomplete: { "en-US": "Incomplete archive request.", "zh-CN": "归档请求不完整" },
    offline: {
        "en-US": "The session host is offline. Archive receipts are unavailable.",
        "zh-CN": "会话主机当前离线，暂不能读取归档回执",
    },
    busy: {
        "en-US": "An action on this session still needs verification. Try again shortly.",
        "zh-CN": "会话已有操作待核对，请稍后再试",
    },
    section: {
        "en-US": "The host hasn’t confirmed the native section.",
        "zh-CN": "宿主尚未确认原生分区",
    },
    moved: { "en-US": "The card moved during verification.", "zh-CN": "卡片在重新核对时已移动" },
    reassigned: {
        "en-US": "The session has already moved elsewhere on the board.",
        "zh-CN": "会话已在看板移入其他位置",
    },
    placement: {
        "en-US": "The native section or session position has changed.",
        "zh-CN": "原生分区或会话位置已变更",
    },
    migration: {
        "en-US": "The migration list has changed. Preview it again.",
        "zh-CN": "迁移清单已变更，请重新预览",
    },
    settings: {
        "en-US":
            "Only native settings can be opened. The previous connection action is incompatible.",
        "zh-CN": "仅可打开原生设置，旧连接操作不兼容",
    },
    mode: {
        "en-US": "First enable task migration mode in an isolated profile.",
        "zh-CN": "请先在隔离配置中启用任务迁移模式",
    },
    noLonger: {
        "en-US": "The host no longer confirms this session is archived.",
        "zh-CN": "宿主不再确认此会话已归档",
    },
    retired: {
        "en-US": "The standalone to-do API has been retired. This client is incompatible.",
        "zh-CN": "独立待办接口已退役，客户端不兼容",
    },
});

export const serviceArchiveDiagnostics = pairDiagnostics(serviceArchiveIssue, (key) =>
    serviceArchiveReason(key),
);
