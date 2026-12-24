import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { sideChatIssue } from "../wire/sideChat.js";

const sideChatReason = messages({
    status: { "en-US": "Side chat status is unconfirmed.", "zh-CN": "侧边会话状态待确认" },
    relation: {
        "en-US": "A side chat’s parent session is unconfirmed.",
        "zh-CN": "有侧边会话的归属待确认",
    },
    stale: { "en-US": "Side chat status is out of date.", "zh-CN": "侧边会话读数已过期" },
    readTimeout: { "en-US": "Reading side chats timed out.", "zh-CN": "侧边会话读取超时" },
    cursor: {
        "en-US": "The list of loaded sessions returned a duplicate page cursor.",
        "zh-CN": "已加载会话目录返回了重复的分页游标",
    },
    pageLimit: {
        "en-US": "The list of loaded sessions reached the page limit.",
        "zh-CN": "已加载会话目录达到分页上限",
    },
    updated: { "en-US": "Side chat status changed.", "zh-CN": "侧边会话状态已更新" },
    accountTimeout: {
        "en-US": "Checking the Codex side chat account timed out.",
        "zh-CN": "Codex 侧边会话账号核对超时",
    },
    disconnected: { "en-US": "Codex disconnected.", "zh-CN": "Codex 连接已断开" },
    accountUnavailable: {
        "en-US": "Couldn’t verify the Codex account.",
        "zh-CN": "无法核对 Codex 账号",
    },
    linksTimeout: {
        "en-US": "Reading Codex side chat links timed out.",
        "zh-CN": "Codex 侧边会话关系读取超时",
    },
    invalidLinks: {
        "en-US": "Codex returned invalid side chat links.",
        "zh-CN": "Codex 侧边会话关系回执无效",
    },
    invalidIndex: {
        "en-US": "The Codex side chat registry is invalid.",
        "zh-CN": "Codex 侧边会话登记表无效",
    },
    unsupported: {
        "en-US": "This version of Codex doesn’t provide side chat links.",
        "zh-CN": "当前 Codex 版本未提供侧边会话关系",
    },
});

export const sideChatDiagnostics = pairDiagnostics(sideChatIssue, (key) => sideChatReason(key));
