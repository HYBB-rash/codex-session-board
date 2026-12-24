export const archiveWindowIssue = {
    unavailable: "请在该会话的官方菜单中归档，当前窗口无法核实归档影响",
    connection: "账号或原生连接已变更，请刷新后重试",
    dialog: "请先处理客户端中已打开的对话框",
    interactive: "此操作需要确认停止执行或移除定时任务，请在桌面客户端归档",
    cancelled: "已取消归档",
    denied: "客户端拒绝了操作，请在官方会话中核对权限和状态",
    changed: "执行或定时任务已变化，请重新确认归档",
    failed: "归档会话失败",
} as const;

export type ArchiveWindowDiagnostic = (typeof archiveWindowIssue)[keyof typeof archiveWindowIssue];
