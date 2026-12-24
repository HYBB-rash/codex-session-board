import { common } from "./common.js";
import { type Locale, messages } from "./core.js";

export const standalone = messages({
    title: { "en-US": "Session board", "zh-CN": "会话看板" },
    description: {
        "en-US": "Organize local and remote Codex sessions with Enhancer",
        "zh-CN": "通过 Enhancer 整理本机与远程 Codex 会话",
    },
    offline: { "en-US": "The session board is offline", "zh-CN": "会话看板离线" },
    open: {
        "en-US": "Open a Codex window with Enhancer installed.",
        "zh-CN": "请打开装有 Enhancer 的 Codex 窗口。",
    },
    unconfirmed: {
        "en-US": "Host and session status can’t be confirmed right now.",
        "zh-CN": "当前无法确认主机和会话状态。",
    },
    reconnect: { "en-US": "Reconnect", "zh-CN": "重新连接" },
    register: {
        "en-US": "Couldn’t register the app. Refresh to try again. You can still use the board.",
        "zh-CN": "应用组件注册失败，请刷新重试。看板仍可正常使用。",
    },
    install: {
        "en-US":
            "Couldn’t open the installation window. Install the session board from the browser menu.",
        "zh-CN": "未能打开安装窗口，请从浏览器菜单安装会话看板。",
    },
    token: {
        "en-US": "Couldn’t read the local board request token.",
        "zh-CN": "无法读取本地看板请求令牌",
    },
    local: { "en-US": "The local board request failed.", "zh-CN": "本地看板操作失败" },
    protocol: { "en-US": "This link protocol isn’t supported.", "zh-CN": "链接协议不受支持" },
    link: { "en-US": "Couldn’t open the link.", "zh-CN": "无法打开链接" },
    unknown: { "en-US": "Unknown board operation.", "zh-CN": "未知看板操作" },
    failed: { "en-US": "Board operation failed.", "zh-CN": "看板操作失败" },
    empty: { "en-US": "The board returned an empty result.", "zh-CN": "看板返回了空结果" },
});

export function manifestLabels(lang: Locale) {
    return {
        lang,
        name: common.catalog.board[lang],
        short_name: standalone.catalog.title[lang],
        description: standalone.catalog.description[lang],
    };
}
