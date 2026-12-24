import { messages } from "./core.js";

export const scopeText = messages({
    targetServer: { "en-US": "Host project", "zh-CN": "主机项目" },
    targetLegacy: { "en-US": "Legacy host project", "zh-CN": "主机旧项目" },
    clientRemote: { "en-US": "Registered locally", "zh-CN": "本机登记" },
    local: { "en-US": "This device", "zh-CN": "本机" },
    remote: { "en-US": "Remote host", "zh-CN": "远程主机" },
    source: { "en-US": "Source", "zh-CN": "来源" },
    allSources: { "en-US": "All sources", "zh-CN": "全部来源" },
    allHosts: { "en-US": "All hosts", "zh-CN": "全部主机" },
    disconnected: { "en-US": "{name} · Disconnected", "zh-CN": "{name} · 未连接" },
    removed: { "en-US": "{name} · Removed", "zh-CN": "{name} · 已移除" },
    unavailable: { "en-US": "{name} · Details unavailable", "zh-CN": "{name} · 资料暂不可读" },
    previous: { "en-US": "Previously selected project", "zh-CN": "上次选择的项目" },
    deleted: {
        "en-US": "Project removed. Showing all sessions.",
        "zh-CN": "项目已移除，已返回全部会话。",
    },
    unknown: { "en-US": "Project unconfirmed", "zh-CN": "项目待确认" },
    workspace: { "en-US": "Default workspace", "zh-CN": "默认工作区" },
    folders: { "en-US": "Project folders: {paths}", "zh-CN": "项目目录：{paths}" },
    cwd: { "en-US": "Working directory: {path}", "zh-CN": "工作目录：{path}" },
    auto: { "en-US": "Automatic", "zh-CN": "自动流转" },
    native: { "en-US": "Native", "zh-CN": "原生状态" },
    past: { "en-US": "History", "zh-CN": "历史状态" },
    manual: { "en-US": "Manually confirmed", "zh-CN": "人工确认" },
    status: { "en-US": "Status source: {source}", "zh-CN": "状态来源：{source}" },
    host: { "en-US": "Host: {name}", "zh-CN": "主机：{name}" },
    stale: {
        "en-US": "Showing the last available project details until the update is confirmed.",
        "zh-CN": "项目资料尚未确认更新，当前显示上次可用信息。",
    },
    loading: { "en-US": "Loading ChatGPT project…", "zh-CN": "ChatGPT 项目资料读取中" },
    missing: { "en-US": "ChatGPT project unavailable", "zh-CN": "ChatGPT 项目不可见" },
    defaultCloud: { "en-US": "Default ChatGPT workspace", "zh-CN": "ChatGPT 默认工作区" },
    pending: { "en-US": "{name} · Project unconfirmed", "zh-CN": "{name} · 归属待确认" },
    cached: { "en-US": "{name} · Cached", "zh-CN": "{name} · 缓存" },
    search: { "en-US": "Search projects, hosts, or paths", "zh-CN": "搜索项目、主机或路径" },
});

export const projectText = messages({
    recent: { "en-US": "Recent", "zh-CN": "最近使用" },
    all: { "en-US": "All projects", "zh-CN": "所有项目" },
    review: {
        "en-US": { one: "{count} session to review", other: "{count} sessions to review" },
        "zh-CN": "待审阅 {count} 条",
    },
    blocked: {
        "en-US": { one: "{count} blocked session", other: "{count} blocked sessions" },
        "zh-CN": "已阻塞 {count} 条",
    },
    outside: {
        "en-US": "Outside this selection: {counts}. Show all sessions.",
        "zh-CN": "当前范围外有{counts}，点击查看全部会话",
    },
    unavailable: { "en-US": "Project unavailable", "zh-CN": "项目暂不可用" },
    switch: { "en-US": "Switch project", "zh-CN": "切换项目" },
    manage: { "en-US": "Manage projects", "zh-CN": "管理项目" },
});
