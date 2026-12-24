import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const cliText = messages({
    probeArguments: {
        "en-US": "official probe does not accept extra arguments.",
        "zh-CN": "official probe 不接受额外参数。",
    },
    windowsOnly: {
        "en-US": "This command only manages Windows shortcuts.",
        "zh-CN": "此操作仅适用于 Windows 快捷方式。",
    },
    removeOwned: {
        "en-US": "Only remove a launcher you have verified belongs to your own installation.",
        "zh-CN": "请仅移除已核实属于自己的增强入口。",
    },
    closePort: {
        "en-US": "Fully quit the official app to close the debugging port.",
        "zh-CN": "如需关闭调试端口，请从官方窗口完全退出应用。",
    },
    officialUsage: {
        "en-US": "Usage: codex-enhancer official {commands}",
        "zh-CN": "用法：codex-enhancer official {commands}",
    },
    invalidEntry: { "en-US": "Invalid desktop launch command.", "zh-CN": "无效的桌面入口。" },
    unsupported: {
        "en-US": "Codex Enhancer cannot launch on this system.",
        "zh-CN": "当前系统不支持 Codex 增强版启动器。",
    },
    migrationUsage: {
        "en-US": "Usage: codex-enhancer {command} preview or {command} {action} <token>",
        "zh-CN": "用法：codex-enhancer {command} preview 或 {command} {action} <迁移确认值>",
    },
    packageArguments: {
        "en-US": "Provide a version and an output directory.",
        "zh-CN": "请指定版本和输出目录。",
    },
    packageTarget: {
        "en-US": "Unsupported package target: {target}",
        "zh-CN": "不支持此打包目标：{target}",
    },
    retired: {
        "en-US":
            "Legacy installation commands are disabled. Keep your data and use the separate recovery tool to inspect the old installation. On Linux, use the official subcommand for the Enhancer launcher.",
        "zh-CN":
            "旧安装命令已停用。请保留数据并使用独立恢复工具核对旧安装。Linux 增强入口使用 official 子命令。",
    },
    usage: {
        "en-US":
            "Usage: codex-enhancer detect|install|start|status|stop|official <{commands}>|package <version> <output> [platform]\n       codex-enhancer archive-migration preview | archive-migration apply|rollback <token>",
        "zh-CN":
            "用法：codex-enhancer detect|install|start|status|stop|official <{commands}>|package <版本> <输出目录> [平台]\n       codex-enhancer archive-migration preview | archive-migration apply|rollback <迁移确认值>",
    },
    nativeUnverified: {
        "en-US": "The current Codex window has not verified local native sections.",
        "zh-CN": "当前 Codex 窗口尚未确认本机原生分区。",
    },
    invalidBinding: {
        "en-US": "The current Codex window returned an invalid local section binding.",
        "zh-CN": "当前 Codex 窗口返回的本机原生分区绑定无效。",
    },
    invalidSectionCount: {
        "en-US": "The current Codex window returned an invalid number of local sections.",
        "zh-CN": "当前 Codex 窗口返回的本机原生分区数无效。",
    },
    migrationConflict: {
        "en-US": "Run rollback and import separately.",
        "zh-CN": "迁移回退与源导入必须分开执行。",
    },
    missingSource: {
        "en-US": "migrate requires --source-config.",
        "zh-CN": "migrate 要求 --source-config。",
    },
    sectionArguments: {
        "en-US": "migrate-sections requires --config and --output.",
        "zh-CN": "migrate-sections 要求 --config 和 --output。",
    },
    unknownCommand: {
        "en-US": "Unknown board command: {command}",
        "zh-CN": "未知看板命令：{command}",
    },
    oneCommand: { "en-US": "Specify only one board command.", "zh-CN": "仅接受一个看板命令。" },
    option: {
        "en-US": "Invalid command option. Run codex-session-board --help. ({code})",
        "zh-CN": "命令选项无效，请运行 codex-session-board --help。（{code}）",
    },
    boardUsage: {
        "en-US":
            "codex-session-board [--config file] [--state-dir directory] {commands}\nConnect to a running Codex Enhancer board.",
        "zh-CN":
            "codex-session-board [--config 文件] [--state-dir 目录] {commands}\n连接到已启动的 Codex Enhancer 看板。",
    },
    invalidConfig: {
        "en-US": "The board configuration must be a JSON object.",
        "zh-CN": "看板配置必须为 JSON 对象。",
    },
    invalidDirectory: {
        "en-US": "enhancerStateDir must be a non-empty path.",
        "zh-CN": "enhancerStateDir 必须为非空路径。",
    },
    missingLegacyConfig: {
        "en-US": "Section migration requires the legacy native section configuration.",
        "zh-CN": "分区迁移要求旧原生分区配置。",
    },
});

export const cliIssue = commandIssues(cliText);
