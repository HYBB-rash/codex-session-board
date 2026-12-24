import type { NativeMethod, PageMethod } from "../../extensions/desktop/native-methods.js";

export const nativeConnectionIssue = {
    timelineCursor: "时间线游标重复",
    timelineEnd: "时间线未找到本轮终止证据",
    session: "看板会话 ID 无效",
    catalog: "原生主机目录无效",
    duplicate: "原生主机目录重复",
    closed: "看板已关闭",
    refresh: "Codex 连接已变更，请刷新后重试",
    projectTimeout: "Codex 本机项目归属读取超时",
    changed: "Codex 连接已变更",
    host: "Codex 回执主机不一致",
    request: "Codex 请求失败",
    turns: "宿主未返回已知的最新轮次，分页回执无效",
    project: "Codex 项目回执无效",
    root: "工作目录必须是目标主机上已存在的目录",
    command: "目标主机命令回执无效",
    file: "目标主机文件回执无效",
    folder: "目标主机目录回执无效",
    catalogTimeout: "Codex 主机目录读取超时",
    menu: "此连接无法复用原生操作，请打开目标会话的官方菜单",
    thread: "Codex 回执会话不一致",
    home: "目标主机的 Codex 数据目录无效",
} as const;

export const hostDisconnected = "Codex 连接已断开 (";
export const nativeConnectionWire = {
    offline: (host: string) => hostDisconnected + host + ")",
    timeout: (method: NativeMethod) => `Codex ${method} 请求超时`,
    page: (method: PageMethod) => `Codex ${method} 分页回执无效`,
};
