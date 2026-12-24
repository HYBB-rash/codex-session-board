import { messages } from "./core.js";

export const stickyHint = messages({
    why: { "en-US": "Taking a break? Jot down why.", "zh-CN": "先放一放也好，想记下原因吗？" },
    reminder: {
        "en-US": "What would you like to remember next time?",
        "zh-CN": "下次回来，想提醒自己什么？",
    },
    deferred: { "en-US": "What made you put this off?", "zh-CN": "是什么让你决定晚点再做？" },
    waiting: {
        "en-US": "What needs to happen before you can continue?",
        "zh-CN": "等什么有了着落，就能继续？",
    },
    tomorrow: { "en-US": "Leave a note for tomorrow.", "zh-CN": "给明天的自己留句话吧。" },
    reply: { "en-US": "Whose reply are you waiting for?", "zh-CN": "等谁的回复，就能接着做了？" },
    break: {
        "en-US": "Pausing here? Leave yourself a hint.",
        "zh-CN": "先歇一歇，要留个小提示吗？",
    },
    when: { "en-US": "When would you like to come back to this?", "zh-CN": "什么时候再来看看它？" },
    hint: {
        "en-US": "A quick note now can save you a guess later.",
        "zh-CN": "记上几笔，下次就不用猜啦。",
    },
    missing: { "en-US": "What else do you need to keep going?", "zh-CN": "还差什么，就能接着做？" },
    pause: { "en-US": "Why did you stop here?", "zh-CN": "为什么决定先停在这儿？" },
    later: {
        "en-US": "What will you want to remember in a few days?",
        "zh-CN": "过几天，想记得哪件事？",
    },
    timing: {
        "en-US": "Waiting for the right time or for news?",
        "zh-CN": "在等时机，还是在等消息？",
    },
    resume: { "en-US": "Where will you pick up next time?", "zh-CN": "下次从哪儿接着做？" },
    brief: {
        "en-US": "Why pause here? A few words will do.",
        "zh-CN": "为什么先放这儿？几个字就好。",
    },
    first: { "en-US": "What do you need to finish first?", "zh-CN": "先办好哪件事，再回来继续？" },
    today: {
        "en-US": "Done for today? What should you remember?",
        "zh-CN": "今天先到这儿，想记住什么？",
    },
    note: {
        "en-US": "What reminder would you like to leave here?",
        "zh-CN": "想把哪句提醒贴在这里？",
    },
});

export const cardDetail = messages({
    unread: { "en-US": "Unread reply", "zh-CN": "有未读回复" },
    failure: { "en-US": "Side chat failed", "zh-CN": "旁聊失败" },
    failureHint: {
        "en-US": "Side chat failed. The main session is unaffected.",
        "zh-CN": "旁聊失败，主会话状态不受影响",
    },
    project: {
        "en-US": "Show project details for {project}",
        "zh-CN": "{project}，点击查看项目详情",
    },
    showNote: { "en-US": "Show full note", "zh-CN": "查看完整备注" },
    hideNote: { "en-US": "Collapse note", "zh-CN": "收起备注" },
    waitingApproval: { "en-US": "Awaiting approval", "zh-CN": "待批准" },
    waitingInput: { "en-US": "Awaiting input", "zh-CN": "待输入" },
    running: { "en-US": "Running", "zh-CN": "执行中" },
    untitledSide: { "en-US": "Untitled side chat", "zh-CN": "未命名侧边会话" },
    sideChats: { "en-US": "Side chats", "zh-CN": "侧边会话" },
    activity: { "en-US": "Side chats · {summary}", "zh-CN": "侧边会话 {summary}" },
});

export const sideCount = messages({
    waitingApproval: { "en-US": "{count} awaiting approval", "zh-CN": "{count} 条待批准" },
    waitingInput: { "en-US": "{count} awaiting input", "zh-CN": "{count} 条待输入" },
    running: { "en-US": "{count} running", "zh-CN": "{count} 条执行中" },
});
