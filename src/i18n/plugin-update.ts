import { messages } from "./core.js";

export const updateText = messages({
    candidate: { "en-US": "the update", "zh-CN": "候选版" },
    fetching: { "en-US": "Downloading {target}…", "zh-CN": "正在获取 {target} 安装包…" },
    verifying: { "en-US": "Verifying {target}…", "zh-CN": "正在校验 {target} 安装包…" },
    installing: { "en-US": "Installing {target}…", "zh-CN": "正在安装 {target}…" },
    reloading: {
        "en-US": "Reloading the board to verify {target}…",
        "zh-CN": "正在重载看板并核对 {target}…",
    },
    current: { "en-US": "You’re up to date.", "zh-CN": "已是最新版。" },
    latest: {
        "en-US": "You’re on the latest version ({version}).",
        "zh-CN": "已是最新版 {version}。",
    },
    active: {
        "en-US": "The board is back online and running {target}.",
        "zh-CN": "{target} 已生效，看板已恢复。",
    },
    reload: {
        "en-US":
            "Installed {target}. Fully quit Codex, restart it and reopen the board. You can also select “Update” to retry the reload.",
        "zh-CN":
            "{target} 已安装，待重载。请完全退出并重新启动 Codex，再打开看板。也可点击「更新」重试重载。",
    },
    reopen: {
        "en-US":
            "Installed {target} and requested a reload. Reopen the board to verify the new version. If it still shows the previous version, restart Codex.",
        "zh-CN":
            "{target} 已安装，已请求重载。请关闭并重新打开看板确认新版。如果仍是旧版，请重启 Codex。",
    },
    installFailed: {
        "en-US":
            "Couldn’t confirm that {target} was installed. Select “Update” to retry the installation.",
        "zh-CN": "未能确认{target}是否安装成功。请点击「更新」重试安装。",
    },
    reloadFailed: {
        "en-US":
            "Installed {target}, but couldn’t confirm the reload. Restart Codex and reopen the board.",
        "zh-CN": "已安装 {target}，重载结果未确认。请重启 Codex 后重新打开看板。",
    },
    failed: {
        "en-US":
            "The update failed. Your installation is unchanged. Check the network or package verification error, then select “Update” again.",
        "zh-CN": "更新失败，原安装未更改。请检查网络或包校验报错，再点击「更新」。",
    },
    running: {
        "en-US": "{status} Current version: {version}.",
        "zh-CN": "{status} 当前运行版本 {version}。",
    },
    reason: { "en-US": "{status} Reason: {reason}", "zh-CN": "{status} 原因：{reason}" },
    busy: { "en-US": "Another installation is in progress…", "zh-CN": "已有安装任务正在运行…" },
    readFailed: {
        "en-US": "Can’t confirm the update status. Reopen the board to check the result. {reason}",
        "zh-CN": "暂时无法确认更新状态。请重新打开看板后核对结果。{reason}",
    },
});
