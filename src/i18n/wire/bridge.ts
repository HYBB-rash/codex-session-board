export const bridgeIssue = {
    native: "原生桌面桥接不可用",
    disconnected: "看板桥接尚未连接",
    closed: "官方窗口已关闭",
    failed: "看板请求失败",
} as const;

export const bridgePrefix = {
    timeout: "看板请求超时：",
    unsupported: "官方窗口不支持模块 ",
} as const;
