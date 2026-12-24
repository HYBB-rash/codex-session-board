import { messages } from "../core.js";

export const updatesText = messages({
    app: { "en-US": "Codex Enhancer", "zh-CN": "Codex 增强版" },
    title: {
        "en-US": "Official app updates and session board compatibility",
        "zh-CN": "官方客户端更新与看板兼容性",
    },
    supported: {
        "en-US": "Supported versions of the official app include {versions}.",
        "zh-CN": "已登记的官方版本包括 {versions}。",
    },
    pending: {
        "en-US":
            "An update is ready. The installed version is {previous}, and the target version could not be verified.\nIf you rely on the board, check compatibility before restarting. You can still use the official update button.",
        "zh-CN":
            "官方更新已就绪。当前版本为 {previous}，更新目标尚无法确认。\n若依赖看板，建议暂缓重启并确认兼容性。你仍可使用官方升级按钮。",
    },
    changed: {
        "en-US": "The official app changed from {previous} to {current}.",
        "zh-CN": "官方客户端已从 {previous} 变为 {current}。",
    },
    recheck: {
        "en-US":
            "Save your work and quit the app completely. Reopen it through Codex Enhancer to verify the new installation.",
        "zh-CN": "请保存工作并完全退出，从增强版重新打开以核验新安装。",
    },
    unsupported: {
        "en-US":
            "This version is not supported yet. Save your work, quit the app completely and use the official launcher until Codex Enhancer is updated.",
        "zh-CN": "该版本尚未适配。请保存工作并完全退出，暂时使用原版，等待增强版更新。",
    },
});
