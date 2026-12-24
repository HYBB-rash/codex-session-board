import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { compatIssue, compatPrefix } from "../wire/compat.js";

const compatReason = messages({
    discovery: {
        "en-US": "This version can discover remote sessions over SSH or Remote Control.",
        "zh-CN": "本版本支持通过 SSH 或 Remote Control 发现远程会话。",
    },
    disconnected: {
        "en-US": "The local board service is disconnected.",
        "zh-CN": "本地看板服务未连接",
    },
    expired: { "en-US": "Local board access has expired.", "zh-CN": "本地看板访问权限已失效" },
    open: {
        "en-US": "Open a Codex window with Enhancer installed.",
        "zh-CN": "请打开装有 Enhancer 的 Codex 窗口",
    },
    reconnected: {
        "en-US": "The Codex board reconnected. Try again.",
        "zh-CN": "Codex 看板已重新连接，请重试",
    },
    invalidPath: { "en-US": "Invalid local board endpoint.", "zh-CN": "本地看板接口无效" },
    replaced: { "en-US": "The board service instance has changed.", "zh-CN": "看板服务实例已变更" },
    failed: { "en-US": "Board operation failed.", "zh-CN": "看板操作失败" },
    state: {
        "en-US": "The board service is using a different data directory.",
        "zh-CN": "看板服务属于其他数据目录",
    },
    identity: {
        "en-US": "The board service identity doesn’t match.",
        "zh-CN": "看板服务身份不一致",
    },
    stop: {
        "en-US": "The board service didn’t acknowledge the stop request.",
        "zh-CN": "看板服务没有确认停止请求",
    },
    exit: {
        "en-US": "The board service hasn’t confirmed that it exited.",
        "zh-CN": "尚未确认看板服务退出",
    },
    version: {
        "en-US": "Another board service version is running. Stop it and restart Enhancer.",
        "zh-CN": "已有其他版本看板服务，请先停止并重新启动 Enhancer",
    },
    port: {
        "en-US": "The port has changed. Stop the running service and restart Enhancer.",
        "zh-CN": "运行服务的端口已变化，请先停止并重新启动 Enhancer",
    },
    config: {
        "en-US": "The configuration has changed. Stop the running service and restart Enhancer.",
        "zh-CN": "运行服务的配置已变化，请先停止并重新启动 Enhancer",
    },
    registry: {
        "en-US": "Invalid board operation registry format.",
        "zh-CN": "看板操作登记格式无效",
    },
    mismatch: {
        "en-US": "The registered board operations don’t match the runtime definitions.",
        "zh-CN": "看板操作登记与运行时定义不一致",
    },
    connect: {
        "en-US":
            "This connection command was retired. Update the client and open the Codex remote connection settings.",
        "zh-CN": "旧版连接操作已停用，请更新客户端后打开 Codex 远程连接设置",
    },
    local: { "en-US": "Open the board from its local address.", "zh-CN": "请从本地看板入口访问" },
    request: { "en-US": "Invalid request format or length.", "zh-CN": "请求格式或长度无效" },
    length: { "en-US": "The request is too long.", "zh-CN": "请求太长" },
    json: { "en-US": "Invalid JSON request.", "zh-CN": "JSON 请求无效" },
    account: {
        "en-US": "The Codex account has changed. Refresh the board.",
        "zh-CN": "Codex 账号已变更，请重新读取看板",
    },
    missing: {
        "en-US": "The verified migration confirmation is missing.",
        "zh-CN": "缺少已核对的迁移确认值",
    },
    notFound: { "en-US": "Endpoint not found.", "zh-CN": "接口不存在" },
    token: {
        "en-US": "The board request token has expired. Reopen the page.",
        "zh-CN": "看板请求令牌已失效，请重新打开页面",
    },
    address: {
        "en-US": "The board couldn’t get the local listening address.",
        "zh-CN": "看板未能取得本机监听地址",
    },
    loading: { "en-US": "The board service is starting.", "zh-CN": "看板服务正在准备" },
    retired: {
        "en-US": "Standalone to-dos have been retired. Update the client and use session actions.",
        "zh-CN": "独立待办已退役，请更新客户端后使用会话操作",
    },
    unsupported: {
        "en-US": "Incompatible board version. Update and reopen the Enhancer window.",
        "zh-CN": "看板版本不兼容，请更新并重新打开增强窗口",
    },
    permissions: {
        "en-US": "The board service receipt has an unexpected owner or permissions.",
        "zh-CN": "看板服务凭据的所有者或权限不符合要求",
    },
    format: { "en-US": "Invalid board service receipt format.", "zh-CN": "看板服务凭据格式无效" },
    running: { "en-US": "A board service instance already exists.", "zh-CN": "已有看板服务实例" },
    object: {
        "en-US": "The board configuration must be a JSON object.",
        "zh-CN": "看板配置必须为 JSON 对象",
    },
    invalidPort: {
        "en-US": "The board configuration port must be an integer from 1 to 65535.",
        "zh-CN": "看板配置中的 port 必须为 1 到 65535 的整数",
    },
});

export const compatDiagnostics = pairDiagnostics(compatIssue, (key) => compatReason(key));

const detail = messages({
    arguments: { "en-US": "Invalid board arguments for {tool}.", "zh-CN": "看板参数无效 {tool}" },
    channel: { "en-US": "Unknown board channel: {channel}", "zh-CN": "未知的看板通道：{channel}" },
});

export function compatDetail(source: string) {
    if (source.startsWith(compatPrefix.arguments))
        return detail("arguments", { tool: source.slice(compatPrefix.arguments.length) });
    if (source.startsWith(compatPrefix.channel))
        return detail("channel", { channel: source.slice(compatPrefix.channel.length) });
    return undefined;
}
