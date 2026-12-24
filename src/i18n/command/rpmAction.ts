import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const rpmActionText = messages({
    running: {
        "en-US": "Quit the original Codex client first. Processes still running: {pids}",
        "zh-CN": "请先退出原 Codex 客户端，仍有进程 {pids}",
    },
    platform: {
        "en-US": "In-place installation requires a verified Fedora x86_64 RPM.",
        "zh-CN": "当前原地安装仅支持已核对的 Fedora x86_64 RPM",
    },
    admin: {
        "en-US":
            "In-place installation modifies system files and requires administrator privileges.",
        "zh-CN": "原地安装修改系统文件，需要管理员权限",
    },
    busy: {
        "en-US": "An RPM update or in-place installation is in progress. Try again later.",
        "zh-CN": "RPM 更新或原地安装事务正在进行，请稍后重试",
    },
    changed: {
        "en-US": "Codex changed during preparation. Recovery files were kept.",
        "zh-CN": "安装准备期间 Codex 已变化，已保留恢复材料",
    },
    record: {
        "en-US": "The in-place installation record is missing. Recovery files were kept.",
        "zh-CN": "原地安装记录缺失，已保留恢复材料",
    },
    transaction: {
        "en-US": "The in-place installation transaction changed.",
        "zh-CN": "原地安装事务已变化",
    },
    previous: {
        "en-US":
            "Codex changed. Remove the previous registration before installing a compatible version.",
        "zh-CN": "Codex 已变化，请先卸载旧登记，再安装兼容版",
    },
    inactive: {
        "en-US": "No board version is active for this in-place installation.",
        "zh-CN": "原地安装没有已激活的看板版本",
    },
    recovery: {
        "en-US": "{error}\nRecovery was incomplete. {recovery}",
        "zh-CN": "{error}\n恢复未完成。{recovery}",
    },
    removing: {
        "en-US": "Finish the previous in-place uninstall first.",
        "zh-CN": "请先完成上一次原地卸载",
    },
    owner: {
        "en-US":
            "Couldn’t verify which installation owns the startup archive. Recovery files were kept.",
        "zh-CN": "启动归档的归属无法核对，已保留恢复材料",
    },
    unverified: {
        "en-US": "Couldn’t verify the in-place installation record for the current Codex client.",
        "zh-CN": "当前 Codex 的原地安装记录无法核对",
    },
    rollback: {
        "en-US": "Finish upgrading the installer before rolling back.",
        "zh-CN": "请先完成安装器升级，不能退回旧版",
    },
    mismatch: {
        "en-US": "This build differs from the registered version {version}.",
        "zh-CN": "构建与已登记的 {version} 不同",
    },
    upgrade: {
        "en-US":
            "Save your draft, quit Codex, then finish the upgrade with the new in-place installer.",
        "zh-CN": "请保存输入，退出 Codex 并使用新版原地安装器完成升级。",
    },
    interrupted: {
        "en-US":
            "The initial in-place installation was interrupted while writing the record. Try installing or uninstalling again.",
        "zh-CN": "首次原地安装在写入记录时中断，请重试安装或卸载",
    },
    phase: {
        "en-US": "The in-place installation transaction is incomplete. Current phase: {phase}",
        "zh-CN": "原地安装事务尚未完成，阶段 {phase}",
    },
    replaced: {
        "en-US":
            "The Codex {version} RPM replaced the session board launcher. Install a compatible board version or remove the old registration.",
        "zh-CN": "Codex {version} 的 RPM 已替换会话看板入口。请安装兼容版看板或清理旧登记。",
    },
    missing: { "en-US": "The Codex RPM file is missing.", "zh-CN": "Codex RPM 文件不存在" },
    check: {
        "en-US":
            "Couldn’t verify the Codex session board’s in-place installation. Keep the recovery files and check the installation status.\n{detail}",
        "zh-CN": "无法核对 Codex 会话看板原地安装。请保留恢复材料并检查安装状态。\n{detail}",
    },
    user: {
        "en-US": "Remove board data as the standard user who runs Codex.",
        "zh-CN": "请用运行 Codex 的普通用户清理看板数据",
    },
    uninstall: {
        "en-US": "Finish uninstalling the in-place session board first.",
        "zh-CN": "请先完成会话看板的原地卸载",
    },
    data: {
        "en-US": "Couldn’t verify the path to the current user’s board data.",
        "zh-CN": "当前用户的看板数据路径无法核对",
    },
});

export const rpmActionIssue = commandIssues(rpmActionText, "rpmAction");
