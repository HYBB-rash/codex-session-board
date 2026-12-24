import { messages } from "./core.js";
import { localizedError } from "./diagnostics.js";
import { titleText } from "./edit-title.js";

export const assistanceText = messages({
    sessionChanged: {
        "en-US": "The current session or account changed.",
        "zh-CN": "当前会话或账号已变更",
    },
    workWindow: {
        "en-US": "The window for this Work session changed.",
        "zh-CN": "Work 所属窗口已变更",
    },
    targetChanged: {
        "en-US": "The original title or host changed. Check the session again.",
        "zh-CN": "原标题或主机已变化，请重新核对",
    },
    accountChanged: { "en-US": "The current account changed.", "zh-CN": "当前账号已变更" },
    nativeChanged: {
        "en-US": "The native connection for this session changed.",
        "zh-CN": "会话的原生连接已变更",
    },
    verifyTitle: {
        "en-US": "Couldn’t verify the session title in Codex.",
        "zh-CN": "未能核对原生会话标题",
    },
    titleLength: {
        "en-US": "Enter a single-line title with up to 60 characters.",
        "zh-CN": "请输入 60 字以内的单行标题",
    },
    renameSkipped: {
        "en-US": "The title changed. The session wasn’t renamed.",
        "zh-CN": "会话标题已变化，未执行改名",
    },
    renameMismatch: {
        "en-US": "The saved title doesn’t match. Check it again.",
        "zh-CN": "保存后的标题与预期不符，请重新核对",
    },
    generationDisabled: {
        "en-US": "Text generation isn’t enabled in this desktop version.",
        "zh-CN": "当前桌面版本未启用文本生成",
    },
    generationPending: {
        "en-US": "The desktop text generation service isn’t ready.",
        "zh-CN": "桌面生成服务未就绪",
    },
    unavailable: {
        "en-US": "The current account or host is unavailable.",
        "zh-CN": "当前账号或主机不可用",
    },
    connectionChanged: {
        "en-US": "The desktop connection changed. Try again.",
        "zh-CN": "桌面连接已变更，请重新操作",
    },
    hostMismatch: { "en-US": "The session host doesn’t match.", "zh-CN": "会话主机不一致" },
    models: { "en-US": "The model list is unavailable.", "zh-CN": "模型列表不可用" },
    modelCursor: { "en-US": "Couldn’t load the next page of models.", "zh-CN": "模型列表分页异常" },
    workUnavailable: {
        "en-US": "This window can’t read Work messages.",
        "zh-CN": "当前窗口无法读取 Work 消息",
    },
    workChanged: { "en-US": "The Work session changed.", "zh-CN": "Work 会话已变更" },
    workFailed: {
        "en-US": "Couldn’t load the Work session. Try again later.",
        "zh-CN": "未能读取 Work 会话，请稍后重试",
    },
    workBusy: {
        "en-US": "Work is busy loading sessions. Try again later.",
        "zh-CN": "Work 会话读取繁忙，请稍后重试",
    },
    microphone: { "en-US": "The microphone is in use.", "zh-CN": "麦克风正在使用中" },
    dictation: { "en-US": "Dictation is unavailable right now.", "zh-CN": "当前无法听写" },
    interrupted: { "en-US": "Dictation was interrupted.", "zh-CN": "听写已中断" },
});

export function assistanceError(assistanceIssue: keyof typeof assistanceText.catalog | "conflict") {
    return Object.assign(
        localizedError(() =>
            assistanceIssue === "conflict"
                ? titleText(assistanceIssue)
                : assistanceText(assistanceIssue),
        ),
        { assistanceIssue },
    );
}
