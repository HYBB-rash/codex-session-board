import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { shell } from "../shell.js";
import { desktopAdapterIssue } from "../wire/desktopAdapter.js";

const text = messages({
    cancelled: {
        "en-US": "The request to open the session was canceled.",
        "zh-CN": "会话打开请求已取消",
    },
    archive: {
        "en-US": "The sidebar closed or the session’s archive eligibility changed.",
        "zh-CN": "侧栏已关闭或归档资格已变更",
    },
    ambiguous: {
        "en-US": "Couldn’t identify a unique native window entry point.",
        "zh-CN": "原生窗口入口有歧义",
    },
    ledger: { "en-US": "The ledger file name is invalid.", "zh-CN": "账本文件名无效" },
    release: {
        "en-US": "Some native commands couldn’t be unregistered.",
        "zh-CN": "原生命令未能全部注销",
    },
    unregister: {
        "en-US": "The native command can’t be unregistered.",
        "zh-CN": "原生命令无法注销",
    },
    rollback: {
        "en-US": "Registering native commands failed, and the changes couldn’t be rolled back.",
        "zh-CN": "原生命令注册和回退失败",
    },
    operation: {
        "en-US": "This version of the desktop app doesn’t support the required sidebar action.",
        "zh-CN": "当前客户端版本不支持所需的侧栏操作。",
    },
    modules: {
        "en-US": "The modules loaded by the official client don’t support the requested action.",
        "zh-CN": "官方窗口已加载的模块与所需操作不匹配",
    },
});

export const desktopAdapterDiagnostics = pairDiagnostics(desktopAdapterIssue, (key) =>
    key === "leftBoard" ? shell(key) : text(key),
);
