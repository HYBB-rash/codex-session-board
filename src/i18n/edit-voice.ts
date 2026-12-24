import { messages } from "./core.js";

export const voiceText = messages({
    starting: { "en-US": "Starting", "zh-CN": "启动中" },
    recording: { "en-US": "Recording", "zh-CN": "录音中" },
    transcribing: { "en-US": "Transcribing", "zh-CN": "转录中" },
    polishing: { "en-US": "Polishing", "zh-CN": "润色中" },
    seconds: { "en-US": "{count}s", "zh-CN": "{count} 秒" },
    preparing: { "en-US": "Getting ready…", "zh-CN": "正在准备中…" },
    processing: { "en-US": "Transcribing…", "zh-CN": "正在转录…" },
    start: { "en-US": "Start dictation", "zh-CN": "开始听写" },
    cancel: { "en-US": "Cancel dictation", "zh-CN": "取消听写" },
    skip: { "en-US": "Use original", "zh-CN": "用原文" },
    skipLabel: {
        "en-US": "Skip polishing and use the original transcript",
        "zh-CN": "跳过润色，使用原文",
    },
    stop: { "en-US": "Stop", "zh-CN": "停止" },
    stopSave: { "en-US": "Stop and save", "zh-CN": "停止并保存" },
    dictate: {
        "en-US": "Dictate a reason for deferring {title}",
        "zh-CN": "听写搁置原因：{title}",
    },
    saveHint: {
        "en-US": "Dictate with Codex. Stopping saves the transcript to the sticky note.",
        "zh-CN": "使用 Codex 听写，停止后直接保存到便利贴",
    },
    hint: {
        "en-US": "Dictate with Codex. Your audio goes to the official transcription service.",
        "zh-CN": "使用 Codex 听写，录音将交由官方服务转录",
    },
    heading: { "en-US": "Sticky note dictation", "zh-CN": "便利贴听写" },
    reason: { "en-US": "Reason for deferring", "zh-CN": "搁置原因" },
    confirm: { "en-US": "Confirm", "zh-CN": "确认" },
    changed: {
        "en-US": "The deferral changed. Copy your text, close this note and check again.",
        "zh-CN": "原搁置已变化。可复制文字，关闭后重新核对。",
    },
    tooLong: {
        "en-US": "Shorten your note to 2,000 characters before confirming.",
        "zh-CN": "内容超过 2000 字，请精简后确认。",
    },
});

export const voiceIssue = messages({
    denied: {
        "en-US": "Allow the desktop app to use your microphone.",
        "zh-CN": "请允许桌面客户端使用麦克风。",
    },
    missing: { "en-US": "No microphone found.", "zh-CN": "没有找到麦克风。" },
    unavailable: {
        "en-US": "The microphone is busy or unavailable. Try again later.",
        "zh-CN": "麦克风正忙或不可用，请稍后再试。",
    },
    failed: {
        "en-US": "Dictation didn’t finish. Your text is intact. Try again or type instead.",
        "zh-CN": "听写未完成，原文已保留。可以重试或直接输入。",
    },
    timeout: {
        "en-US": "Dictation timed out. Your text is intact.",
        "zh-CN": "听写超时，原文已保留。",
    },
    interrupted: {
        "en-US": "Dictation was interrupted. Your text is intact.",
        "zh-CN": "听写已中断，原文已保留。",
    },
    empty: { "en-US": "Couldn’t hear you. Try again.", "zh-CN": "没听清，再说一次吧。" },
    saveFailed: {
        "en-US": "Couldn’t save. Select the pencil to review your draft.",
        "zh-CN": "保存失败，已保留草稿。请点铅笔核对。",
    },
    oversized: {
        "en-US": "Your draft exceeds 2,000 characters. Select the pencil to shorten it.",
        "zh-CN": "超过 2000 字，已留作草稿。请点铅笔精简。",
    },
    automatic: {
        "en-US": "Dictation stopped automatically. Select the pencil to review your draft.",
        "zh-CN": "听写已自动结束，请点铅笔核对草稿。",
    },
    unsaved: {
        "en-US": "You have an unsaved sticky note. Select the pencil to review it first.",
        "zh-CN": "有未保存的便签，请先点铅笔核对。",
    },
    restored: {
        "en-US": "Review your restored sticky note before saving.",
        "zh-CN": "已恢复未保存的便签，请核对。",
    },
    dirty: {
        "en-US": "You have unsaved changes. Confirm or cancel to continue.",
        "zh-CN": "修改尚未保存，请确认或取消。",
    },
});
export type VoiceIssue = keyof typeof voiceIssue.catalog;
