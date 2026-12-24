import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const distributionText = messages({
    mcpOutput: { "en-US": "Couldn’t build the MCP App.", "zh-CN": "无法生成 MCP 应用。" },
    offlineOutput: {
        "en-US": "The offline page script is missing.",
        "zh-CN": "缺少离线页面脚本。",
    },
    workerOutput: {
        "en-US": "Couldn’t build the PWA service worker.",
        "zh-CN": "无法生成 PWA 服务工作线程脚本。",
    },
    target: {
        "en-US": "Expected local, all, core or stage",
        "zh-CN": "构建目标应为 local、all、core 或 stage",
    },
    fedora: {
        "en-US": "Start the combined build from Fedora x86_64",
        "zh-CN": "请在 Fedora x86_64 上启动多平台构建",
    },
    version: { "en-US": "Expected version X.Y.Z", "zh-CN": "请使用 X.Y.Z 格式的版本号" },
    linked: {
        "en-US": "Refusing a linked installer directory",
        "zh-CN": "安装包目录不能是符号链接",
    },
    changed: { "en-US": "Source changed during packaging", "zh-CN": "打包过程中源文件已更改" },
    arguments: {
        "en-US": "Expected --local, --all or --stage",
        "zh-CN": "请使用 --local、--all 或 --stage",
    },
    preparing: { "en-US": "Preparing {file}", "zh-CN": "正在准备 {file}" },
    ready: {
        "en-US": "The offline Mac build files are ready. Generate the PKG on an Apple Silicon Mac.",
        "zh-CN": "Mac 离线制包材料已就绪，仍需在 Apple Silicon Mac 上生成 PKG。",
    },
    built: {
        "en-US":
            "Internal test installers are ready. Release checks are still pending.\n{destination}",
        "zh-CN": "内部试装包已生成，尚未通过正式发布验收。\n{destination}",
    },
    dependency: {
        "en-US": "Unexpected launcher dependency: {name}",
        "zh-CN": "启动器依赖异常：{name}",
    },
    file: {
        "en-US": "Refusing linked or non-regular file: {file}",
        "zh-CN": "文件是符号链接或非常规文件：{file}",
    },
    platform: { "en-US": "Unsupported installer target", "zh-CN": "不支持此安装包目标平台" },
    rebuild: { "en-US": "Rebuild before packaging", "zh-CN": "请先重新构建再打包" },
    listener: {
        "en-US": "Build the pinned mac-listener-arm64 on a Mac before packaging",
        "zh-CN": "打包前请先在 Mac 上构建指定版本的 mac-listener-arm64",
    },
    helper: { "en-US": "macOS helper changed", "zh-CN": "macOS 辅助程序已更改" },
    archive: {
        "en-US": "Unverified Node distribution file: {file}",
        "zh-CN": "Node 分发文件未通过验证：{file}",
    },
    offline: {
        "en-US": "Missing offline Node archive: {file}",
        "zh-CN": "缺少 Node 离线压缩包：{file}",
    },
    macSource: { "en-US": "Unexpected Mac source", "zh-CN": "Mac 源文件异常" },
    macInput: { "en-US": "Unexpected Mac input", "zh-CN": "Mac 打包材料异常" },
    macPreparation: { "en-US": "Invalid Mac preparation version", "zh-CN": "Mac 打包材料版本无效" },
    macEnv: {
        "en-US": "Set CODEX_ENHANCER_MAC_LISTENER to a verified Mac build of mac-listener-arm64",
        "zh-CN":
            "请将 CODEX_ENHANCER_MAC_LISTENER 设为已核验的 Mac 构建产物 mac-listener-arm64 的路径",
    },
    macVersion: { "en-US": "Mac input version mismatch", "zh-CN": "Mac 打包材料的版本不匹配" },
    macBuilder: {
        "en-US": "Set CODEX_ENHANCER_MAC_BUILDER to a trusted Apple Silicon SSH alias",
        "zh-CN": "请将 CODEX_ENHANCER_MAC_BUILDER 设为可信 Apple Silicon Mac 的 SSH 别名",
    },
    macPath: { "en-US": "Unexpected Mac workspace path", "zh-CN": "Mac 工作目录路径异常" },
    macLinked: { "en-US": "Refusing linked input", "zh-CN": "打包材料不能是符号链接" },
    macTransfer: {
        "en-US": "Mac transfer failed verification",
        "zh-CN": "Mac 传输的文件未通过核验",
    },
    macPackage: { "en-US": "Invalid macOS package version", "zh-CN": "macOS 安装包版本无效" },
    macBinary: {
        "en-US": "Mac listener proof binary does not match this source revision",
        "zh-CN": "用于核验 Mac 监听进程的程序与当前源码版本不符",
    },
    windows: {
        "en-US": "NSIS did not generate an x64 installer",
        "zh-CN": "NSIS 未生成 x64 安装程序",
    },
    windowsVersion: {
        "en-US": "Invalid Windows package version",
        "zh-CN": "Windows 安装包版本无效",
    },
    buildDependency: {
        "en-US": "Unverified build dependency: {file}",
        "zh-CN": "构建依赖未通过验证：{file}",
    },
    rpm: { "en-US": "Unexpected RPM output", "zh-CN": "RPM 构建输出异常" },
    scriptlet: { "en-US": "Unexpected scriptlet", "zh-CN": "RPM 含有意外的脚本片段" },
    rpmLanguage: { "en-US": "Missing RPM localization", "zh-CN": "RPM 缺少本地化信息" },
    rpmVersion: {
        "en-US": "Inconsistent RPM and runtime versions",
        "zh-CN": "RPM 与运行时版本不一致",
    },
    rpmInvalid: { "en-US": "Invalid RPM version", "zh-CN": "RPM 版本无效" },
    signatureDirectory: { "en-US": "Unsafe RPM signing directory", "zh-CN": "RPM 签名目录不安全" },
    fingerprintFile: { "en-US": "Unsafe RPM fingerprint file", "zh-CN": "RPM 指纹文件不安全" },
    fingerprint: { "en-US": "Invalid RPM signing fingerprint", "zh-CN": "RPM 签名指纹无效" },
    key: { "en-US": "RPM signing key not found", "zh-CN": "找不到 RPM 签名密钥" },
    noSignature: { "en-US": "No verified trial signature", "zh-CN": "试装包签名未通过核验" },
    noFingerprint: { "en-US": "Missing trial fingerprint", "zh-CN": "缺少试装包签名指纹" },
    signing: {
        "en-US":
            "Signing the RPM with the project key. Unlock it in the GnuPG window. Public key fingerprint: {fingerprint}",
        "zh-CN": "正在使用项目密钥签署 RPM。请在 GnuPG 窗口解锁。公钥指纹 {fingerprint}",
    },
    temporary: {
        "en-US":
            "One-time RPM test signature for verification in an isolated VM only. Public key fingerprint: {fingerprint}",
        "zh-CN": "一次性 RPM 测试签名，仅供隔离虚拟机核验。公钥指纹 {fingerprint}",
    },
});

export const distributionIssue = commandIssues(distributionText);
