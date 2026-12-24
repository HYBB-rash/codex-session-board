export const migrationIssue = {
    database: "迁移状态库完整性核对失败",
    platform: "当前平台无法锁定并恢复热回滚日志，需要干净的 SQLite 副本",
    lock: "无法锁定热回滚日志来源，可能仍有写入者或系统缺少 flock --fcntl",
    journals: "WAL 和热回滚日志同时存在，无法确认源状态",
    object: "旧配置必须为 JSON 对象",
    data: "旧配置缺少有效的 data_dir",
    destination: "迁移目标不能位于旧数据目录中",
    notPublished: "迁移尚未发布",
    receipt: "迁移凭证无效",
    extra: "迁移目录含有额外文件",
    identifier: "迁移编号不匹配",
    missingId: "旧会话没有会话 ID",
    account: "迁移需要明确的 Codex 账号绑定",
    host: "迁移主机绑定必须一对一，本机只允许绑定本机",
    binding: "旧看板迁移绑定必须指明 Codex 账号、用户与主机",
    placement: "旧会话落位值无效",
} as const;

export const migrationPrefix = {
    symlink: "迁移路径包含符号链接：",
    isDirectory: "迁移路径不是目录：",
    isFile: "迁移路径不是普通文件：",
    exists: "迁移目标已经存在，不会覆盖：",
    source: "迁移源文件不存在：",
    missing: "迁移文件不存在：",
    identity: "旧主机目录不符合主机身份哈希格式：",
    host: "缺少迁移主机目录：",
    changed: "迁移文件内容已改变：",
    extra: "迁移目录含有额外文件：",
} as const;
export function migrationPathError(kind: keyof typeof migrationPrefix, path: string) {
    return Object.assign(new Error(migrationPrefix[kind] + path), { kind });
}
