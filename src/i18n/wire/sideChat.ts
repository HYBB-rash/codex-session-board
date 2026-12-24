export const missingSideChatTitle = "未命名侧边会话";

export const sideChatIssue = {
    status: "侧边会话状态待确认",
    relation: "有侧边会话的归属待确认",
    stale: "侧边会话读数已过期",
    readTimeout: "侧边会话读取超时",
    cursor: "已加载会话目录返回了重复的分页游标",
    pageLimit: "已加载会话目录达到分页上限",
    updated: "侧边会话状态已更新",
    accountTimeout: "Codex 侧边会话账号核对超时",
    disconnected: "Codex 连接已断开",
    accountUnavailable: "无法核对 Codex 账号",
    linksTimeout: "Codex 侧边会话关系读取超时",
    invalidLinks: "Codex 侧边会话关系回执无效",
    invalidIndex: "Codex 侧边会话登记表无效",
    unsupported: "当前 Codex 版本未提供侧边会话关系",
} as const;
