import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { activityIssue } from "../wire/activity.js";

const activityReason = messages({
    checkingInput: { "en-US": "Checking for new input", "zh-CN": "正在核对新输入" },
    approval: {
        "en-US": "Waiting for your approval to continue.",
        "zh-CN": "等待你批准后继续执行。",
    },
    input: {
        "en-US": "Execution is paused while waiting for your answer.",
        "zh-CN": "执行暂停，等待你回答交互问题。",
    },
    running: { "en-US": "The agent is working on this turn.", "zh-CN": "AI 正在执行本轮任务。" },
    system: {
        "en-US": "Resolve the system error to continue.",
        "zh-CN": "执行遇到系统异常，需要处理后继续。",
    },
    failed: {
        "en-US": "This turn failed. Resolve the issue and try again.",
        "zh-CN": "本轮请求失败，需要处理后重试。",
    },
    interrupted: {
        "en-US": "This turn was interrupted. The cause is unconfirmed.",
        "zh-CN": "本轮执行已中断，原因尚未核实。",
    },
});

export const activityDiagnostics = pairDiagnostics(activityIssue, (key) => activityReason(key));
