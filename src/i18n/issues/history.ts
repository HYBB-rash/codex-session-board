import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { historyIssue } from "../wire/history.js";

const historyReason = messages({
    receipt: { "en-US": "Invalid history check response.", "zh-CN": "无效的历史核对回执" },
    identity: { "en-US": "Invalid history check ID.", "zh-CN": "无效的历史核对标识" },
    page: { "en-US": "Invalid page of turns.", "zh-CN": "轮次分页无效" },
    turn: { "en-US": "Invalid turn ID.", "zh-CN": "轮次 ID 无效" },
    unknown: { "en-US": "Unknown turn status.", "zh-CN": "未知轮次状态" },
    status: {
        "en-US": "Couldn’t verify the current turn’s status.",
        "zh-CN": "无法核对当前轮次状态",
    },
    cursor: {
        "en-US": "The turn history returned a repeated cursor.",
        "zh-CN": "历史轮次游标重复",
    },
    changed: {
        "en-US": "The turn changed while it was being read. Try again.",
        "zh-CN": "读取期间轮次发生变化，请重试",
    },
});

export const historyDiagnostics = pairDiagnostics(historyIssue, (key) => historyReason(key));
