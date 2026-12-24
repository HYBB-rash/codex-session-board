import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const hostCheckText = messages({
    owner: {
        "en-US": "Unexpected owner, permissions or type for system path: {path}",
        "zh-CN": "系统路径的所有者、权限或文件类型异常：{path}",
    },
    record: {
        "en-US": "No verifiable RPM record for system file: {path}",
        "zh-CN": "RPM 没有可核对的系统文件记录：{path}",
    },
    links: {
        "en-US": "Expected a regular file with no additional hard links: {path}",
        "zh-CN": "预期为独立的常规文件：{path}",
    },
    changed: {
        "en-US": "File differs from the RPM record: {path}",
        "zh-CN": "文件与 RPM 记录不同：{path}",
    },
    binary: {
        "en-US": "The Codex executable differs from the verified build.",
        "zh-CN": "Codex 可执行文件与经过验收的构建不同",
    },
    backend: {
        "en-US": "Codex App Server differs from the verified build.",
        "zh-CN": "Codex App Server 与经过验收的构建不同",
    },
    version: {
        "en-US": "Could not read the current Codex build version.",
        "zh-CN": "无法读取 Codex 的当前构建版本",
    },
    patch: {
        "en-US": "The RPM was replaced, but the old patch remains. Recovery files have been kept.",
        "zh-CN": "RPM 已换包但旧补丁仍在，已保留恢复材料",
    },
    loader: {
        "en-US": "The RPM startup entry still contains the board loader.",
        "zh-CN": "RPM 启动入口仍包含看板 Loader",
    },
    linux: {
        "en-US": "Only the verified official chatgpt x86_64 RPM is supported.",
        "zh-CN": "仅支持已核对的官方 chatgpt x86_64 RPM",
    },
    incompatible: {
        "en-US": "Codex {version} has not passed compatibility checks for the official RPM.",
        "zh-CN": "Codex {version} 尚未通过官方 RPM 兼容性验证",
    },
    fingerprint: {
        "en-US": "The Codex RPM build fingerprint has not passed compatibility checks.",
        "zh-CN": "Codex RPM 的构建指纹尚未通过兼容性验证",
    },
    mismatch: {
        "en-US": "File differs from the official RPM build: {path}",
        "zh-CN": "文件与官方 RPM 构建不同：{path}",
    },
    installation: {
        "en-US": "The Codex build differs from the in-place installation record.",
        "zh-CN": "Codex 构建与原地安装记录不同",
    },
    community: {
        "en-US":
            "A community build was detected. Create a copy from the official chatgpt RPM in a separate directory.",
        "zh-CN": "检测到社区版客户端，请在独立目录中从官方 chatgpt RPM 创建副本",
    },
    unsupported: {
        "en-US": "Unsupported Codex Desktop platform.",
        "zh-CN": "不支持此 Codex Desktop 平台",
    },
    rpm: {
        "en-US": "The official OpenAI chatgpt x86_64 RPM was not found.",
        "zh-CN": "未找到 OpenAI 官方 chatgpt x86_64 RPM",
    },
    app: {
        "en-US": "Codex Desktop was not found in Applications.",
        "zh-CN": "在“应用程序”中找不到 Codex Desktop",
    },
    executable: {
        "en-US": "Invalid app bundle executable.",
        "zh-CN": "应用程序包中的可执行文件无效",
    },
    main: {
        "en-US": "Expected exactly one app archive with a main entry. Found {count}.",
        "zh-CN": "需要一个包含主入口的应用归档，实际找到 {count} 个。",
    },
    metadata: {
        "en-US": "Incomplete Codex metadata in {path}.",
        "zh-CN": "{path} 中的 Codex 元数据不完整。",
    },
    metadataVersion: { "en-US": "Version missing from {path}.", "zh-CN": "{path} 中缺少版本号。" },
    cleanup: { "en-US": "The cleanup path could not be verified.", "zh-CN": "清理路径无法核对" },
    protected: {
        "en-US":
            "The cleanup path contains legacy data or recovery files. Move them to a separate directory first.",
        "zh-CN": "清理路径含旧数据或保全材料，请先移至独立目录",
    },
    preferences: {
        "en-US":
            "The cleanup path contains legacy session links or preferences. Back them up separately first.",
        "zh-CN": "清理路径含旧会话关联或偏好，请先单独保全",
    },
    watcher: {
        "en-US": "An upgrade checker with the same name is already registered: {path}",
        "zh-CN": "已有同名的升级检查器登记：{path}",
    },
    absolute: {
        "en-US": "systemd watcher paths must be absolute single-line paths",
        "zh-CN": "systemd 监视器路径必须是单行绝对路径",
    },
    continuation: {
        "en-US": "the watched directory cannot end with a systemd line continuation",
        "zh-CN": "监视目录路径不能以 systemd 续行符结尾",
    },
    summary: {
        "en-US":
            "Path: {path}\nCodex version: {version}\nRuntime: {runtime}\nChromium: {chromium}\nPackage: {package}\nArchive: {archive}\nEntry: {entry}\nFuses: {fuses}",
        "zh-CN":
            "路径：{path}\nCodex 版本：{version}\n运行时：{runtime}\nChromium：{chromium}\n安装包：{package}\n归档：{archive}\n入口：{entry}\n功能开关：{fuses}",
    },
    none: { "en-US": "Not found", "zh-CN": "未找到" },
    noRpm: { "en-US": "Not an RPM", "zh-CN": "不是 RPM" },
});

export const hostCheckIssue = commandIssues(hostCheckText, "hostCheck");
