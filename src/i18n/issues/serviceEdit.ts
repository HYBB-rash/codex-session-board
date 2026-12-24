import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { serviceEditIssue } from "../wire/serviceEdit.js";

const serviceEditReason = messages({
    validReason: {
        "en-US": "Enter a valid reason for the deferral.",
        "zh-CN": "请提交有效的搁置原因",
    },
    currentTurn: {
        "en-US": "The current turn hasn’t been confirmed. Refresh and try again.",
        "zh-CN": "尚未确认当前轮次，请刷新后重试",
    },
    busy: {
        "en-US": "This session is still active. Its status can’t be changed.",
        "zh-CN": "执行尚未结束，不能更改会话状态",
    },
    terminal: {
        "en-US": "The end of this turn hasn’t been confirmed. Refresh and try again.",
        "zh-CN": "尚未确认本轮已结束，请刷新后重试",
    },
    interruption: {
        "en-US": "This session can’t be deferred until the cause of the interruption is confirmed.",
        "zh-CN": "尚未确认中断原因，不能搁置会话",
    },
    transition: { "en-US": "Invalid session lifecycle update.", "zh-CN": "无效的会话生命周期提交" },
    decision: {
        "en-US": "The session decision has changed. Try again.",
        "zh-CN": "会话决定已变化，请重试",
    },
    permissions: {
        "en-US": "The session’s ownership or permissions have changed.",
        "zh-CN": "会话归属或权限已变化",
    },
    activity: {
        "en-US": "This session has new activity. Check again.",
        "zh-CN": "会话已有新的活动，请重新核对",
    },
    card: {
        "en-US": "The card has moved or its input has changed. Refresh and try again.",
        "zh-CN": "卡片位置或输入已更新，请刷新后重试",
    },
    turn: {
        "en-US": "The current turn couldn’t be identified uniquely. Try again.",
        "zh-CN": "当前轮次身份不唯一，请重试",
    },
    input: {
        "en-US": "The input for this independent session is unverified.",
        "zh-CN": "独立执行会话的输入尚未核实",
    },
    host: {
        "en-US": "This session has changed hosts. Try again.",
        "zh-CN": "会话所属主机已变化，请重试",
    },
    identity: {
        "en-US":
            "The saved identity for this independent session doesn’t match. Check it in the official app.",
        "zh-CN": "独立执行会话的持久身份不一致，请在官方客户端核对",
    },
    changed: {
        "en-US": "The turn, input, or execution status changed during verification. Check again.",
        "zh-CN": "核对期间轮次、输入或执行状态已变更，请重新核对",
    },
    saving: { "en-US": "This card is being saved.", "zh-CN": "该卡片正在保存" },
    route: {
        "en-US":
            "The original action is unconfirmed. It can’t be submitted through another connection.",
        "zh-CN": "原操作未确认，不能通过其他路由提交",
    },
    readOnly: { "en-US": "This session is currently read-only.", "zh-CN": "此会话目前只读" },
    expired: {
        "en-US": "The previous deferral has expired. Check the session again.",
        "zh-CN": "原搁置已失效，请重新核对当前会话",
    },
    running: {
        "en-US": "This session is still active and can’t be deferred.",
        "zh-CN": "执行尚未结束，不能搁置会话",
    },
    notDeferred: { "en-US": "This session isn’t deferred.", "zh-CN": "此会话没有可取消的搁置" },
    unsaved: {
        "en-US": "The previous change hasn’t been saved yet. Try again shortly.",
        "zh-CN": "上一项变更尚未保存，请稍后重试",
    },
    stale: { "en-US": "The last execution status check has expired.", "zh-CN": "执行观察已过期" },
    archive: {
        "en-US": "The archive result is unconfirmed. Refresh and try again.",
        "zh-CN": "会话归档待核对，请刷新后重试",
    },
    connection: {
        "en-US": "The connection changed during the session check. Try again.",
        "zh-CN": "会话核对期间连接已变更，请重试",
    },
    presence: {
        "en-US":
            "The host hasn’t confirmed that this session is still in the active list. Refresh and try again.",
        "zh-CN": "宿主尚未确认此会话仍在活动目录，请刷新后重试",
    },
    archived: {
        "en-US":
            "Find this session in the archive and restore it to continue the conversation or edit it.",
        "zh-CN": "请在已归档会话中查看，恢复后可继续对话或编辑。",
    },
    access: {
        "en-US": "The session identity or permission to edit it has changed.",
        "zh-CN": "当前会话身份或编辑资格已变更",
    },
    cached: {
        "en-US": "Only cached project data is available. Run discovery again.",
        "zh-CN": "项目当前仅有缓存，请重新发现",
    },
    project: {
        "en-US": "The project has changed. Refresh and select it again.",
        "zh-CN": "项目已变更，请刷新后选择",
    },
    resume: {
        "en-US": "Review and confirm the creation request before resuming it.",
        "zh-CN": "请确认并核对待恢复的新建请求",
    },
    legacy: {
        "en-US": "First check the result of this earlier creation request in Codex.",
        "zh-CN": "请先在 Codex 核对这个旧新建请求的结果",
    },
    missing: {
        "en-US":
            "The original session hasn’t been read back yet. Check the connection and refresh.",
        "zh-CN": "原会话尚未读回，请核对连接后刷新",
    },
    draft: { "en-US": "Invalid draft receipt from Codex.", "zh-CN": "Codex 草稿回执无效" },
    draftHost: {
        "en-US": "The Codex draft receipt is from a different host.",
        "zh-CN": "Codex 草稿回执主机不一致",
    },
    first: {
        "en-US": "The first message in the new session hasn’t been received yet.",
        "zh-CN": "尚未读到新会话的首条消息",
    },
    finished: {
        "en-US": "The earlier creation request has ended. Select the target again.",
        "zh-CN": "旧新建请求已结束，请重新选择目标",
    },
    operation: { "en-US": "Invalid creation request ID.", "zh-CN": "新建操作 ID 无效" },
    reused: {
        "en-US": "This creation request has already been used for another project.",
        "zh-CN": "新建操作已用于其他项目",
    },
    confirmation: {
        "en-US": "The project assignment confirmation has expired. Refresh and confirm again.",
        "zh-CN": "项目分配确认已失效，请刷新后重新确认",
    },
    assignment: {
        "en-US": "The project assignment has changed. Refresh and try again.",
        "zh-CN": "项目归属已变更，请刷新后重试",
    },
    pending: {
        "en-US": "Codex hasn’t confirmed the project assignment yet.",
        "zh-CN": "Codex 尚未确认项目归属",
    },
    ledger: {
        "en-US": "The board ledger has changed. Try again.",
        "zh-CN": "看板账本已变更，请重试",
    },
    sort: { "en-US": "Invalid sort order.", "zh-CN": "排序不合法" },
});

export const serviceEditDiagnostics = pairDiagnostics(serviceEditIssue, (key) =>
    serviceEditReason(key),
);
