import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { migrationIssue, migrationPrefix } from "../wire/migration.js";

const migrationReason = messages({
    database: {
        "en-US": "The migrated state database failed the integrity check.",
        "zh-CN": "迁移状态库完整性核对失败",
    },
    platform: {
        "en-US":
            "This platform can’t lock and recover a hot rollback journal. Provide a clean SQLite copy.",
        "zh-CN": "当前平台无法锁定并恢复热回滚日志，需要干净的 SQLite 副本",
    },
    lock: {
        "en-US":
            "The source of the hot rollback journal couldn’t be locked. Another writer may still be active, or flock --fcntl may be unavailable.",
        "zh-CN": "无法锁定热回滚日志来源，可能仍有写入者或系统缺少 flock --fcntl",
    },
    journals: {
        "en-US":
            "Both a WAL and a hot rollback journal are present. The source state can’t be verified.",
        "zh-CN": "WAL 和热回滚日志同时存在，无法确认源状态",
    },
    object: {
        "en-US": "The legacy configuration must be a JSON object.",
        "zh-CN": "旧配置必须为 JSON 对象",
    },
    data: {
        "en-US": "The legacy configuration has no valid data_dir.",
        "zh-CN": "旧配置缺少有效的 data_dir",
    },
    destination: {
        "en-US": "Choose a migration destination outside the legacy data directory.",
        "zh-CN": "迁移目标不能位于旧数据目录中",
    },
    notPublished: { "en-US": "The migration hasn’t been published.", "zh-CN": "迁移尚未发布" },
    receipt: { "en-US": "Invalid migration receipt.", "zh-CN": "迁移凭证无效" },
    extra: {
        "en-US": "The migration directory contains additional files.",
        "zh-CN": "迁移目录含有额外文件",
    },
    identifier: { "en-US": "The migration ID doesn’t match.", "zh-CN": "迁移编号不匹配" },
    missingId: { "en-US": "A legacy session has no session ID.", "zh-CN": "旧会话没有会话 ID" },
    account: {
        "en-US": "Bind the migration to a specific Codex account.",
        "zh-CN": "迁移需要明确的 Codex 账号绑定",
    },
    host: {
        "en-US":
            "Map each source host to exactly one destination. The local host must map to itself.",
        "zh-CN": "迁移主机绑定必须一对一，本机只允许绑定本机",
    },
    binding: {
        "en-US": "The legacy board mapping must include the Codex account, user and host.",
        "zh-CN": "旧看板迁移绑定必须指明 Codex 账号、用户与主机",
    },
    placement: { "en-US": "Invalid legacy session placement.", "zh-CN": "旧会话落位值无效" },
});

export const migrationDiagnostics = pairDiagnostics(migrationIssue, (key) => migrationReason(key));

const detail = messages({
    symlink: {
        "en-US": "Migration path contains a symbolic link: {path}",
        "zh-CN": "迁移路径包含符号链接：{path}",
    },
    isDirectory: {
        "en-US": "Expected a directory at the migration path: {path}",
        "zh-CN": "迁移路径不是目录：{path}",
    },
    isFile: {
        "en-US": "Expected a regular file at the migration path: {path}",
        "zh-CN": "迁移路径不是普通文件：{path}",
    },
    exists: {
        "en-US": "The migration destination already exists and won’t be overwritten: {path}",
        "zh-CN": "迁移目标已经存在，不会覆盖：{path}",
    },
    source: {
        "en-US": "Migration source file not found: {path}",
        "zh-CN": "迁移源文件不存在：{path}",
    },
    missing: { "en-US": "Migration file not found: {path}", "zh-CN": "迁移文件不存在：{path}" },
    identity: {
        "en-US": "The legacy host directory doesn’t match the host identity hash format: {path}",
        "zh-CN": "旧主机目录不符合主机身份哈希格式：{path}",
    },
    host: {
        "en-US": "Missing host directory in the migration: {path}",
        "zh-CN": "缺少迁移主机目录：{path}",
    },
    changed: {
        "en-US": "The migrated file has changed: {path}",
        "zh-CN": "迁移文件内容已改变：{path}",
    },
    extra: {
        "en-US": "Additional file in the migration directory: {path}",
        "zh-CN": "迁移目录含有额外文件：{path}",
    },
});

const keys = Object.keys(migrationPrefix) as (keyof typeof migrationPrefix)[];
export function migrationDetail(source: string) {
    for (const key of keys) {
        const prefix = migrationPrefix[key];
        if (source.startsWith(prefix) && source.length > prefix.length)
            return detail(key, { path: source.slice(prefix.length) });
    }
    return undefined;
}
