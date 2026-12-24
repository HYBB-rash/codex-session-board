import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { archiveWindowIssue } from "../wire/archiveWindow.js";

const archiveWindowReason = messages({
    unavailable: {
        "en-US":
            "This window can’t verify the effects of archiving. Use the session’s menu in the official client.",
        "zh-CN": "请在该会话的官方菜单中归档，当前窗口无法核实归档影响",
    },
    connection: {
        "en-US": "The account or native connection changed. Refresh and try again.",
        "zh-CN": "账号或原生连接已变更，请刷新后重试",
    },
    dialog: {
        "en-US": "Finish the open dialog in the client first.",
        "zh-CN": "请先处理客户端中已打开的对话框",
    },
    interactive: {
        "en-US":
            "Confirm stopping execution or removing a scheduled task by archiving in the desktop client.",
        "zh-CN": "此操作需要确认停止执行或移除定时任务，请在桌面客户端归档",
    },
    cancelled: { "en-US": "Archiving canceled.", "zh-CN": "已取消归档" },
    denied: {
        "en-US":
            "The client refused this action. Check the session’s permissions and status in the official client.",
        "zh-CN": "客户端拒绝了操作，请在官方会话中核对权限和状态",
    },
    changed: {
        "en-US": "Execution or scheduled tasks changed. Confirm archiving again.",
        "zh-CN": "执行或定时任务已变化，请重新确认归档",
    },
    failed: { "en-US": "Couldn’t archive the session.", "zh-CN": "归档会话失败" },
});

export const archiveWindowDiagnostics = pairDiagnostics(archiveWindowIssue, (key) =>
    archiveWindowReason(key),
);
