import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { storageIssue } from "../wire/storage.js";

const storageReason = messages({
    settlement: { "en-US": "Invalid archive settlement.", "zh-CN": "无效的归档结清" },
    workspace: { "en-US": "Invalid cloud workspace configuration.", "zh-CN": "云端工作区配置无效" },
    legacy: {
        "en-US": "Legacy lifecycle records are read-only. Use the host migration tool.",
        "zh-CN": "旧生命周期记录为只读，请使用宿主迁移工具",
    },
    observations: { "en-US": "Invalid observation batch.", "zh-CN": "无效的观察批次" },
    account: { "en-US": "The Codex account is unavailable.", "zh-CN": "Codex 账号不可用" },
    project: {
        "en-US": "Another window updated the project action. Check again.",
        "zh-CN": "项目操作已由另一窗口更新，请重新核对",
    },
    change: { "en-US": "Invalid board change record.", "zh-CN": "无效的看板变更记录" },
    card: {
        "en-US": "The card changed. Refresh and try again.",
        "zh-CN": "卡片已更新，请刷新后重试",
    },
    observationLedger: { "en-US": "Invalid observation ledger.", "zh-CN": "无效的观察账本" },
    config: {
        "en-US": "The board configuration must be a JSON object.",
        "zh-CN": "看板配置应为 JSON 对象",
    },
    settings: {
        "en-US": "Invalid board state mode or pagination settings.",
        "zh-CN": "看板状态模式或分页配置不合法",
    },
    parameters: { "en-US": "Invalid session action parameters.", "zh-CN": "会话操作参数无效" },
    defer: {
        "en-US": "Submit the reason for deferring separately.",
        "zh-CN": "请单独提交搁置原因",
    },
    intent: { "en-US": "Specify the intended session action.", "zh-CN": "请提交会话操作意图" },
    cloudState: { "en-US": "Invalid cloud management status.", "zh-CN": "云端管理状态无效" },
    sort: {
        "en-US": "The sort order changed. Refresh to continue.",
        "zh-CN": "排序已变更，请刷新",
    },
    draft: {
        "en-US": "This creation request is already linked to another project.",
        "zh-CN": "新建请求已绑定另一个项目",
    },
    ipc: {
        "en-US": "Codex Enhancer rejected the IPC request.",
        "zh-CN": "增强版拒绝了进程间通信请求。",
    },
    ledger: { "en-US": "Invalid board ledger.", "zh-CN": "看板账本无效。" },
    journal: { "en-US": "Invalid board project journal.", "zh-CN": "看板项目日志无效。" },
    cloudRecord: { "en-US": "Invalid cloud board record.", "zh-CN": "云端看板记录无效。" },
    cache: { "en-US": "Invalid task cache.", "zh-CN": "任务缓存无效。" },
    worker: { "en-US": "Invalid board storage worker.", "zh-CN": "看板存储进程无效。" },
});

export const storageDiagnostics = pairDiagnostics(storageIssue, (key) => storageReason(key));
