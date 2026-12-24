import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { serviceHistoryIssue } from "../wire/serviceHistory.js";

const serviceHistoryReason = messages({
    ready: {
        "en-US": "The official index still returned no earlier turns after the check.",
        "zh-CN": "官方索引核对后仍未返回历史轮次",
    },
    threadUnsupported: {
        "en-US": "This session doesn’t support rebuilding the history index.",
        "zh-CN": "此会话不支持历史索引补建",
    },
    disabled: {
        "en-US": "The official history index is disabled for this connection.",
        "zh-CN": "当前连接未启用官方历史索引能力",
    },
    unsupported: {
        "en-US": "This host doesn’t support rebuilding the history index.",
        "zh-CN": "当前宿主不支持历史索引补建",
    },
    rejected: {
        "en-US": "The host declined to rebuild the history index for this session.",
        "zh-CN": "宿主拒绝了此会话的历史索引补建请求",
    },
    pending: {
        "en-US": "The official index is still processing. We’ll check again automatically.",
        "zh-CN": "官方索引仍在处理，稍后自动核对",
    },
    failed: {
        "en-US": "The history index request failed. We’ll check again automatically.",
        "zh-CN": "历史索引请求失败，稍后自动核对",
    },
    timeout: {
        "en-US": "The history index request timed out. We’ll check again automatically.",
        "zh-CN": "历史索引请求超时，稍后自动核对",
    },
    invalid: {
        "en-US":
            "The official index returned an invalid response. We’ll check again automatically.",
        "zh-CN": "官方索引回执无效，稍后自动核对",
    },
    identity: {
        "en-US": "Session identity mismatch. Check the session in the official app.",
        "zh-CN": "会话身份不一致，请在官方客户端核对",
    },
    phase: {
        "en-US": "The session’s execution status is unconfirmed.",
        "zh-CN": "会话执行状态待核对",
    },
    noTurn: { "en-US": "There’s no first turn to check yet.", "zh-CN": "尚无可核对的首轮" },
    format: {
        "en-US":
            "No earlier turns were returned. This history format can’t be rebuilt automatically.",
        "zh-CN": "未读到历史轮次，当前历史格式不能自动补建",
    },
    noEnd: {
        "en-US": "The earlier turn has no matching end record.",
        "zh-CN": "历史轮次缺少同轮终止记录",
    },
    noInput: {
        "en-US": "The earlier turn has no matching user input.",
        "zh-CN": "历史轮次缺少同轮用户输入",
    },
    latest: {
        "en-US": "The host didn’t return the latest known turn. Check again.",
        "zh-CN": "宿主未返回已知的最新轮次，请重新核对",
    },
    runningTurn: { "en-US": "The latest turn is in progress.", "zh-CN": "最新轮次正在执行" },
    approval: { "en-US": "Waiting for approval", "zh-CN": "会话正在等待批准" },
    input: { "en-US": "Waiting for input", "zh-CN": "会话正在等待输入" },
    running: { "en-US": "Session in progress", "zh-CN": "会话正在执行" },
    unconfirmed: {
        "en-US": "The host hasn’t confirmed that the session has ended.",
        "zh-CN": "宿主尚未确认会话已终止",
    },
    unknown: {
        "en-US": "The host can’t confirm the session’s execution status right now.",
        "zh-CN": "宿主当前无法确认会话执行状态",
    },
    readOnly: { "en-US": "This session is currently read-only.", "zh-CN": "此会话当前只读" },
    system: { "en-US": "A system error occurred during execution.", "zh-CN": "执行遇到系统异常" },
    completed: { "en-US": "Turn completed", "zh-CN": "本轮已结束" },
    turnFailed: { "en-US": "Turn failed", "zh-CN": "本轮执行失败" },
    interrupted: {
        "en-US": "Turn interrupted. The cause is unconfirmed.",
        "zh-CN": "本轮已中断，原因待确认",
    },
    stopped: { "en-US": "Stopped by the user", "zh-CN": "已确认用户停止" },
    checking: { "en-US": "Some sessions need another check.", "zh-CN": "部分会话等待重新核对" },
    ownership: {
        "en-US": "The identity associated with this past session has changed.",
        "zh-CN": "历史会话的所属身份已变化",
    },
    access: {
        "en-US": "The access or execution status of this past session has changed.",
        "zh-CN": "历史会话的访问或执行状态已变化",
    },
    historyTimeout: { "en-US": "The history check timed out.", "zh-CN": "历史核对超时" },
    checkingPhase: {
        "en-US": "Checking the latest execution status",
        "zh-CN": "正在核对最新执行阶段",
    },
});

export const serviceHistoryDiagnostics = pairDiagnostics(serviceHistoryIssue, (key) =>
    serviceHistoryReason(key),
);
