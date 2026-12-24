import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { desktopWorldIssue } from "../wire/desktopWorld.js";

const text = messages({
    context: {
        "en-US": "The Codex desktop app context is unavailable.",
        "zh-CN": "无法读取 Codex 桌面应用上下文。",
    },
    navigation: { "en-US": "Codex navigation is unavailable.", "zh-CN": "Codex 导航不可用。" },
    ambiguous: {
        "en-US":
            "Multiple local Codex projects use the same folders. It’s unclear which project to open.",
        "zh-CN": "Codex 中有多个本机项目使用相同目录，无法确定要打开的项目",
    },
    read: {
        "en-US": "This version of Codex can’t read the native project list on this host.",
        "zh-CN": "当前 Codex 版本无法读取此主机的原生项目目录",
    },
    retired: {
        "en-US": "The previous Codex account is no longer active.",
        "zh-CN": "原 Codex 账号已不再活跃。",
    },
    directory: {
        "en-US": "Remote projects in Codex require exactly one working directory.",
        "zh-CN": "Codex 原生远程目录只接受一个工作目录",
    },
    catalog: {
        "en-US": "The native project list is unavailable in this version of Codex.",
        "zh-CN": "当前 Codex 版本的原生项目目录不可用",
    },
    write: {
        "en-US": "This version of Codex can’t save changes to native projects.",
        "zh-CN": "当前 Codex 版本的原生项目写入不可用",
    },
    create: {
        "en-US": "This version of Codex can’t create native projects on this host.",
        "zh-CN": "当前 Codex 版本无法新建此主机的原生项目",
    },
    changed: {
        "en-US": "The native Codex project changed. Check it again.",
        "zh-CN": "Codex 原生项目已变更，请重新核对",
    },
    remove: {
        "en-US": "This version of Codex can’t remove native projects from this host.",
        "zh-CN": "当前 Codex 版本无法移除此主机的原生项目",
    },
    edit: {
        "en-US": "This version of Codex can’t edit native projects on this host.",
        "zh-CN": "当前 Codex 版本无法编辑此主机的原生项目",
    },
    missing: {
        "en-US":
            "This project isn’t registered in Codex. Check the folder in Codex project settings.",
        "zh-CN": "Codex 尚未登记此项目，请在原生项目设置中核对目录",
    },
    register: {
        "en-US": "Native project registration is unavailable in Codex.",
        "zh-CN": "Codex 原生项目登记入口不可用",
    },
    composer: {
        "en-US": "This version of Codex doesn’t provide access to the native composer.",
        "zh-CN": "当前 Codex 版本未提供原生输入页入口",
    },
    entry: { "en-US": "The native window entry point changed.", "zh-CN": "原生窗口入口已变化" },
    modules: {
        "en-US": "The Codex desktop module loader is unavailable.",
        "zh-CN": "Codex 桌面模块加载器不可用。",
    },
    account: {
        "en-US": "Codex account capabilities are unavailable.",
        "zh-CN": "无法获取 Codex 账号能力。",
    },
    login: { "en-US": "Sign in to Codex to continue.", "zh-CN": "请先登录 Codex。" },
    dataPath: {
        "en-US": "This version of Codex can’t read the host data path.",
        "zh-CN": "当前 Codex 版本的主机数据路径接口不可用",
    },
    dataHome: {
        "en-US": "The target host didn’t provide a usable Codex data folder.",
        "zh-CN": "目标主机未提供可用的 Codex 数据目录",
    },
    destination: {
        "en-US": "The destination section in Codex is unavailable.",
        "zh-CN": "Codex 目标分区不可用。",
    },
    moved: { "en-US": "The session moved in the sidebar.", "zh-CN": "会话在侧栏中的位置已变更。" },
    workspace: {
        "en-US": "This app build can’t detect workspace changes.",
        "zh-CN": "此 App 构建无法观察工作区切换",
    },
    window: {
        "en-US": "The Codex desktop window is unavailable.",
        "zh-CN": "Codex 桌面窗口不可用。",
    },
});

export const desktopWorldDiagnostics = pairDiagnostics(desktopWorldIssue, (key) => text(key));
