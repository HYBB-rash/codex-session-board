import { messages } from "../core.js";
import { commandIssues } from "./issues.js";

export const retirementText = messages({
    usage: { "en-US": "Usage: {commands}", "zh-CN": "用法：{commands}" },
    failed: {
        "en-US":
            "Verification failed. Keep the original records and check the scope, permissions, digest, directories and source version.",
        "zh-CN": "核对失败，请保留原始记录并检查范围、权限、摘要、目录与来源版本。",
    },
    columns: { "en-US": "Couldn’t read column preferences.", "zh-CN": "无法读取列偏好" },
    account: { "en-US": "Couldn’t read the account ledger.", "zh-CN": "无法读取账号账本" },
    ledger: {
        "en-US": "Check the ledger and the legacy client status again.",
        "zh-CN": "请重新核对账本与旧端状态",
    },
    legacy: { "en-US": "The legacy ledger has changed.", "zh-CN": "旧账本已经更新" },
    mismatch: {
        "en-US": "The saved column preferences don’t match the expected values.",
        "zh-CN": "列偏好读回与预期不符",
    },
    changed: {
        "en-US": "The source files or preservation manifest changed.",
        "zh-CN": "源文件或保全清单已变化",
    },
    seal: {
        "en-US": "Before sealing, quit the legacy client and export unsaved input.",
        "zh-CN": "旧端退出、未存输入导出后才能封存",
    },
    invalid: { "en-US": "Invalid output path.", "zh-CN": "输出路径无效" },
    separate: {
        "en-US": "Keep the output separate from the originals and the sealed archive.",
        "zh-CN": "输出必须与原件和封存目录分离",
    },
    evidence: {
        "en-US":
            "The receipt doesn’t match the sealed scope. We can’t verify that the old client stopped writing or confirm the native identity.",
        "zh-CN": "当前回执与封存范围不符，无法核实旧端停写或原生身份",
    },
    damaged: {
        "en-US": "Check corrupted records and missing attachments first.",
        "zh-CN": "请先核对损坏的记录或缺失的附件",
    },
    absolute: { "en-US": "Enter a normalized absolute path.", "zh-CN": "需要规范绝对路径" },
    directory: {
        "en-US": "The directory is missing or unavailable.",
        "zh-CN": "目录不存在或未连接",
    },
    missing: {
        "en-US": "The migration file is missing or its ownership is unclear.",
        "zh-CN": "迁移文件缺失或归属不明",
    },
    privateDirectory: {
        "en-US": "Use a private directory owned by the current user.",
        "zh-CN": "需要当前用户的私有目录",
    },
    complete: { "en-US": "Provide the complete directory.", "zh-CN": "请提供完整目录" },
    detached: {
        "en-US": "Keep the archive separate from the source directory.",
        "zh-CN": "封存目录必须独立于源目录",
    },
    target: {
        "en-US": "Run this command on the verified target host.",
        "zh-CN": "请在已核实的目标主机执行",
    },
    scope: { "en-US": "Invalid preservation scope.", "zh-CN": "保全范围无效" },
    unknown: {
        "en-US": "Found a legacy storage directory with unknown ownership.",
        "zh-CN": "检测到无法归属的旧存储目录",
    },
    name: { "en-US": "The filename can’t be preserved safely.", "zh-CN": "文件名无法安全保全" },
    marker: {
        "en-US": "The legacy migration receipt is invalid. Check the host and account.",
        "zh-CN": "旧迁移回执无效，请核对主机与账号",
    },
    corrupt: { "en-US": "The legacy record is corrupt.", "zh-CN": "旧记录损坏" },
});

export const retirementIssue = commandIssues(retirementText);
