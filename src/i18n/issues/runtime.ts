import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { runtimeIssue } from "../wire/runtime.js";

const runtimeReason = messages({
    eligibility: {
        "en-US": "Archive eligibility in the sidebar has expired. Check again.",
        "zh-CN": "侧栏归档资格已失效，请重新核对",
    },
    archive: { "en-US": "Missing archive request.", "zh-CN": "缺少归档请求" },
    changed: { "en-US": "The current session changed.", "zh-CN": "当前会话已变更" },
    state: { "en-US": "Missing session status.", "zh-CN": "缺少会话状态" },
    closed: { "en-US": "The Codex window closed.", "zh-CN": "Codex 窗口已关闭" },
    account: { "en-US": "The Codex board account changed.", "zh-CN": "Codex 看板账号已变更" },
    timeout: { "en-US": "The Codex board request timed out.", "zh-CN": "Codex 看板请求超时" },
    owner: { "en-US": "Invalid file watch owner.", "zh-CN": "文件监听归属无效" },
    watch: { "en-US": "Invalid file watch request.", "zh-CN": "文件监听请求无效" },
});

export const runtimeDiagnostics = pairDiagnostics(runtimeIssue, (key) => runtimeReason(key));
