import { messages } from "./core.js";

export const columnText = messages({
    board: { "en-US": "Session board", "zh-CN": "会话状态看板" },
    jump: { "en-US": "Session counts and column shortcuts", "zh-CN": "状态数量和列跳转" },
    scroll: { "en-US": "Scroll horizontally to see all columns", "zh-CN": "横向滚动查看状态列" },
    expand: {
        "en-US": { one: "Show {count} more session", other: "Show {count} more sessions" },
        "zh-CN": "展开其余 {count} 个",
    },
    collapse: { "en-US": "Show fewer", "zh-CN": "收起" },
    unplacedCount: { "en-US": "Unassigned sessions {count}", "zh-CN": "未归列会话 {count}" },
    reverse: { "en-US": "Undo deferral", "zh-CN": "取消搁置" },
    move: { "en-US": "Move to {state}", "zh-CN": "移到{state}" },
    moving: {
        "en-US": "The session is no longer available. Refresh and try again.",
        "zh-CN": "当前无法保存，请刷新后重试。",
    },
    unplaced: { "en-US": "Unassigned", "zh-CN": "未归列" },
    cached: {
        "en-US": "Last known status. Waiting for the client to confirm.",
        "zh-CN": "上次确认，客户端待核对",
    },
    offline: { "en-US": "Offline. Last confirmed {time}", "zh-CN": "离线，确认于 {time}" },
    unknown: { "en-US": "Offline. Status not confirmed.", "zh-CN": "离线，尚未确认" },
    updated_at: { "en-US": "Last updated", "zh-CN": "更新时间" },
    created_at: { "en-US": "Created", "zh-CN": "创建时间" },
    recent_reply_at: { "en-US": "Latest reply", "zh-CN": "最近对话更新" },
    updated_at_short: { "en-US": "Updated", "zh-CN": "更新" },
    created_at_short: { "en-US": "Created", "zh-CN": "创建" },
    recent_reply_at_short: { "en-US": "Reply", "zh-CN": "最近回复" },
    asc: { "en-US": "Oldest first", "zh-CN": "旧的在前" },
    desc: { "en-US": "Newest first", "zh-CN": "新的在前" },
    menu: { "en-US": "Sort {state}", "zh-CN": "{state}排序" },
    direction: { "en-US": "Time order", "zh-CN": "时间方向" },
    by: { "en-US": "By {field}", "zh-CN": "按{field}" },
    field: { "en-US": "Sort by", "zh-CN": "排序依据" },
    order: {
        "en-US": "More options for {state}. Sorted by {field}, {order}",
        "zh-CN": "{state}列更多操作，按{field}排序，{order}",
    },
    pending: {
        "en-US": "More options for {state}. Loading {pending}. Sorted by {field}, {order} for now.",
        "zh-CN": "{state}列更多操作，正在读取{pending}，当前按{field}排序，{order}",
    },
    selected: {
        "en-US": "{state} sorted by {field}, {order}.",
        "zh-CN": "{state}已选择{field}，{order}。",
    },
    invalid: {
        "en-US": "Couldn’t confirm the sort order. Refresh to check.",
        "zh-CN": "排序回执无法确认，请刷新核对。",
    },
});
