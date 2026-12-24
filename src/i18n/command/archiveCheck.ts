import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const archiveCheckText = messages({
    short: { "en-US": "ASAR header is shorter than 16 bytes", "zh-CN": "ASAR 文件头不足 16 字节" },
    size: { "en-US": "ASAR size pickle is not a uint32", "zh-CN": "ASAR 大小字段未按 uint32 编码" },
    payload: {
        "en-US": "ASAR header pickle size does not match its payload",
        "zh-CN": "ASAR 文件头声明的长度与实际内容不符",
    },
    alignment: { "en-US": "ASAR header string is not aligned", "zh-CN": "ASAR 文件头字符串未对齐" },
    json: { "en-US": "ASAR header JSON was truncated", "zh-CN": "ASAR 文件头中的 JSON 不完整" },
    directory: { "en-US": "ASAR header is not a directory", "zh-CN": "ASAR 文件头不是目录" },
    file: { "en-US": "ASAR entry is not a file: {path}", "zh-CN": "ASAR 条目不是文件：{path}" },
    offset: {
        "en-US": "ASAR entry has an unreadable offset: {path}",
        "zh-CN": "ASAR 条目的偏移量不可读：{path}",
    },
    truncated: { "en-US": "ASAR entry was truncated: {path}", "zh-CN": "ASAR 条目不完整：{path}" },
    duplicate: { "en-US": "Duplicate ASAR entry: {path}", "zh-CN": "ASAR 中有重复条目：{path}" },
    data: { "en-US": "ASAR data section ended early", "zh-CN": "ASAR 数据区提前结束" },
    checksum: { "en-US": "Startup archive checksum changed", "zh-CN": "启动归档的校验和已变化" },
    stock: {
        "en-US": "Restore the stock renderer before installing a loader",
        "zh-CN": "请先恢复原版渲染程序，再安装加载器",
    },
    sentinel: { "en-US": "Loader sentinel is missing", "zh-CN": "缺少加载器标识" },
    loaded: {
        "en-US": "Startup archive already contains a loader",
        "zh-CN": "启动归档已包含加载器",
    },
    missing: { "en-US": "Startup loader was not installed", "zh-CN": "未安装启动加载器" },
    codeHash: {
        "en-US": "Missing macOS code directory hash",
        "zh-CN": "缺少 macOS 代码目录哈希值",
    },
    seal: {
        "en-US": "ASAR bytes do not match OpenAI's resource seal",
        "zh-CN": "ASAR 内容与 OpenAI 的资源签名不符",
    },
    anchor: {
        "en-US": "Session notice renderer anchor changed",
        "zh-CN": "会话通知的渲染锚点已变化",
    },
    framework: { "en-US": "Truncated Electron framework", "zh-CN": "Electron 框架文件不完整" },
});

export const archiveCheckIssue = commandIssues(archiveCheckText, "archiveCheck");
