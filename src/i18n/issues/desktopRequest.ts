import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { desktopRequestIssue } from "../wire/desktopRequest.js";

const text = messages({
    local: { "en-US": "The local project folder is invalid.", "zh-CN": "本机项目目录无效。" },
    route: {
        "en-US": "The board navigation request has an invalid owner.",
        "zh-CN": "看板导航请求的归属无效。",
    },
    project: { "en-US": "The native project details are invalid.", "zh-CN": "原生项目信息无效。" },
    operationId: {
        "en-US": "The native project operation ID is invalid.",
        "zh-CN": "原生项目操作 ID 无效。",
    },
    operation: {
        "en-US": "The native project operation is invalid.",
        "zh-CN": "原生项目操作无效。",
    },
    request: { "en-US": "The desktop board request is invalid.", "zh-CN": "桌面看板请求无效。" },
    watchMain: {
        "en-US": "The active session subscription is invalid.",
        "zh-CN": "当前会话订阅无效。",
    },
    workspace: { "en-US": "The workspace subscription is invalid.", "zh-CN": "工作区订阅无效。" },
    watch: { "en-US": "The session subscription is invalid.", "zh-CN": "会话订阅无效。" },
    target: {
        "en-US": "The session subscription target is invalid.",
        "zh-CN": "会话订阅目标无效。",
    },
    account: { "en-US": "The board account is invalid.", "zh-CN": "看板账号无效。" },
    draft: { "en-US": "The board draft ID is invalid.", "zh-CN": "看板草稿 ID 无效。" },
    host: { "en-US": "The board host is invalid.", "zh-CN": "看板主机无效。" },
    memberships: {
        "en-US": "The request for local project assignments is invalid.",
        "zh-CN": "本机项目归属请求无效。",
    },
    destination: { "en-US": "The target project is invalid.", "zh-CN": "目标项目无效。" },
    thread: { "en-US": "The session ID is invalid.", "zh-CN": "会话 ID 无效。" },
    cloud: {
        "en-US": "This desktop runtime doesn’t support cloud writes.",
        "zh-CN": "此桌面运行时未开放云端写入",
    },
});

export const desktopRequestDiagnostics = pairDiagnostics(desktopRequestIssue, (key) => text(key));
