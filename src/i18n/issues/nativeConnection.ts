import { hostId } from "../../extensions/desktop/identity.js";
import { nativeMethods, pageMethods } from "../../extensions/desktop/native-methods.js";
import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import {
    hostDisconnected,
    nativeConnectionIssue,
    nativeConnectionWire,
} from "../wire/nativeConnection.js";

const text = messages({
    timelineCursor: {
        "en-US": "The timeline returned a duplicate cursor.",
        "zh-CN": "时间线游标重复",
    },
    timelineEnd: {
        "en-US": "The timeline doesn’t confirm that this turn ended.",
        "zh-CN": "时间线未找到本轮终止证据",
    },
    session: { "en-US": "The board session ID is invalid.", "zh-CN": "看板会话 ID 无效" },
    catalog: { "en-US": "The native host list is invalid.", "zh-CN": "原生主机目录无效" },
    duplicate: {
        "en-US": "The native host list contains duplicate entries.",
        "zh-CN": "原生主机目录重复",
    },
    closed: { "en-US": "The board has closed.", "zh-CN": "看板已关闭" },
    refresh: {
        "en-US": "The Codex connection changed. Refresh and try again.",
        "zh-CN": "Codex 连接已变更，请刷新后重试",
    },
    projectTimeout: {
        "en-US": "Reading local Codex project assignments timed out.",
        "zh-CN": "Codex 本机项目归属读取超时",
    },
    changed: { "en-US": "The Codex connection changed.", "zh-CN": "Codex 连接已变更" },
    host: {
        "en-US": "The Codex response came from a different host.",
        "zh-CN": "Codex 回执主机不一致",
    },
    request: { "en-US": "The Codex request failed.", "zh-CN": "Codex 请求失败" },
    turns: {
        "en-US": "The host omitted the latest known turn. The page response is invalid.",
        "zh-CN": "宿主未返回已知的最新轮次，分页回执无效",
    },
    project: { "en-US": "The Codex project response is invalid.", "zh-CN": "Codex 项目回执无效" },
    root: {
        "en-US": "The working directory must already exist on the target host.",
        "zh-CN": "工作目录必须是目标主机上已存在的目录",
    },
    command: {
        "en-US": "The target host returned an invalid command response.",
        "zh-CN": "目标主机命令回执无效",
    },
    file: {
        "en-US": "The target host returned an invalid file response.",
        "zh-CN": "目标主机文件回执无效",
    },
    folder: {
        "en-US": "The target host returned an invalid folder response.",
        "zh-CN": "目标主机目录回执无效",
    },
    catalogTimeout: {
        "en-US": "Reading the Codex host list timed out.",
        "zh-CN": "Codex 主机目录读取超时",
    },
    menu: {
        "en-US":
            "Native actions are unavailable over this connection. Open the session menu in Codex.",
        "zh-CN": "此连接无法复用原生操作，请打开目标会话的官方菜单",
    },
    thread: {
        "en-US": "The Codex response is for a different session.",
        "zh-CN": "Codex 回执会话不一致",
    },
    home: {
        "en-US": "The Codex data folder on the target host is invalid.",
        "zh-CN": "目标主机的 Codex 数据目录无效",
    },
});

const details = messages({
    timeout: {
        "en-US": "Codex request timed out ({method}).",
        "zh-CN": "Codex {method} 请求超时",
    },
    page: {
        "en-US": "Invalid page response from Codex ({method}).",
        "zh-CN": "Codex {method} 分页回执无效",
    },
    offline: {
        "en-US": "Codex disconnected from host {host}.",
        "zh-CN": "Codex 连接已断开 ({host})",
    },
});

export const nativeConnectionDiagnostics = [
    ...pairDiagnostics(nativeConnectionIssue, (key) => text(key)),
    ...nativeMethods.map(
        (method) =>
            [nativeConnectionWire.timeout(method), () => details("timeout", { method })] as const,
    ),
    ...pageMethods.map(
        (method) => [nativeConnectionWire.page(method), () => details("page", { method })] as const,
    ),
];

export function nativeConnectionDetail(source: string) {
    if (!source.startsWith(hostDisconnected) || !source.endsWith(")")) return;
    const host = hostId(source.slice(hostDisconnected.length, -1));
    return host ? details("offline", { host }) : undefined;
}
