import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const controllerText = messages({
    noBridge: { "en-US": "Could not connect the board bridge.", "zh-CN": "无法建立看板桥接" },
    refused: {
        "en-US": "The official window did not accept the board bridge.",
        "zh-CN": "官方窗口没有接受看板桥接",
    },
    replaced: { "en-US": "The board bridge was replaced.", "zh-CN": "看板桥接已更换" },
    notMounted: {
        "en-US": "The session board entry did not appear in the native sidebar.",
        "zh-CN": "会话看板入口没有出现在原生侧栏",
    },
    editor: {
        "en-US": "The old editor is still running. Save your work and close the old window first.",
        "zh-CN": "旧版编辑器仍在运行，请先保存输入并退出旧窗口。",
    },
    notVacant: {
        "en-US": "This window already has enhancements or its native bridge is not ready.",
        "zh-CN": "当前窗口已有增强能力或原生桥接尚未就绪。",
    },
    login: { "en-US": "Sign in to the official app first.", "zh-CN": "请先在官方窗口中完成登录" },
    account: { "en-US": "The signed-in account has changed.", "zh-CN": "官方账号已更换" },
    connection: {
        "en-US": "The connection to the official window has changed.",
        "zh-CN": "官方窗口连接已变更",
    },
    timeout: {
        "en-US": "The board did not load in the official Codex window before the timeout.",
        "zh-CN": "官方 Codex 窗口没有在限定时间内挂载看板",
    },
    noLauncher: {
        "en-US": "Use the board launcher to start the official Codex app first.",
        "zh-CN": "请先通过看板启动器启动官方 Codex",
    },
    unverified: {
        "en-US": "Could not verify the board controller process.",
        "zh-CN": "无法确认看板控制器进程",
    },
    previous: {
        "en-US":
            "Save your work and close the previous Enhancer window before starting this version.",
        "zh-CN": "请先保存输入并退出旧版增强窗口，再启动当前版本。",
    },
    noWindow: {
        "en-US": "Could not verify an enhanced window for this controller. Try again shortly.",
        "zh-CN": "当前控制器没有可核实的增强窗口，请稍后重试。",
    },
    invalid: {
        "en-US": "The official app instance is no longer valid.",
        "zh-CN": "官方启动实例已失效",
    },
    notStarted: {
        "en-US": "The board service did not start. See {path}.",
        "zh-CN": "看板服务没有启动，请查看 {path}",
    },
    stop: {
        "en-US":
            "The controller did not confirm it stopped. Fully quit Codex from the official window.",
        "zh-CN": "控制器没有确认退出。请从官方窗口完全退出 Codex。",
    },
});

export const controllerIssue = commandIssues(controllerText);
