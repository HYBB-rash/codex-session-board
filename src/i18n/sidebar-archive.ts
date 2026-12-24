import { messages } from "./core.js";

export const sidebarArchive = messages({
    restoring: {
        "en-US": "Waiting for confirmation that the session was restored.",
        "zh-CN": "恢复操作待核对",
    },
    pending: {
        "en-US": "Waiting for confirmation that the session was archived.",
        "zh-CN": "归档结果待核对",
    },
    readOnly: {
        "en-US": "This session is currently read-only.",
        "zh-CN": "此会话当前只读",
    },
    cloud: {
        "en-US": "Waiting to verify cloud archive permissions.",
        "zh-CN": "等待核实云端归档凭据",
    },
    target: {
        "en-US": "Waiting to verify the session to archive.",
        "zh-CN": "等待核实归档目标",
    },
    access: {
        "en-US": "Refresh to check your access to this session.",
        "zh-CN": "请刷新后核对会话访问权限",
    },
    expired: {
        "en-US": "This session is no longer available.",
        "zh-CN": "当前会话已失效",
    },
    unsupported: {
        "en-US": "This action isn’t available in the sidebar.",
        "zh-CN": "侧栏不支持此操作",
    },
    busy: {
        "en-US": "Another action is in progress.",
        "zh-CN": "当前有其他操作正在处理",
    },
    moved: {
        "en-US":
            "The list changed. Move the pointer away, then select the session to archive again.",
        "zh-CN": "位置已变更，请移开指针后重新选择要归档的会话",
    },
});
