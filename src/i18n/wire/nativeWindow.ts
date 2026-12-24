export const nativeWindowIssue = {
    window: "无法确认 Codex 原生窗口",
    renderer: "无法确认 Linux 渲染入口",
    platform: "无法确认官方窗口平台",
    modules: "原生窗口模块尚未就绪",
    disconnected: "Codex 窗口尚未连接",
    host: "原生主机连接不可用",
    state: "原生主机状态不可用",
    hosts: "原生主机目录不可用",
    offline: "原生主机未连接",
    replaced: "原生连接已更换",
    unverified: "原生连接尚未核对",
    archive: "请在官方会话菜单中归档",
    unsupported: "客户端未提供原生归档能力",
} as const;

export type WindowDiagnostic = (typeof nativeWindowIssue)[keyof typeof nativeWindowIssue];
