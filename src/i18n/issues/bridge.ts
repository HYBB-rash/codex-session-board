import { messages } from "../core.js";
import { pairDiagnostics } from "../pair.js";
import { bridgeIssue, bridgePrefix } from "../wire/bridge.js";

const bridgeReason = messages({
    native: { "en-US": "The native desktop bridge is unavailable.", "zh-CN": "原生桌面桥接不可用" },
    disconnected: { "en-US": "The board bridge isn’t connected.", "zh-CN": "看板桥接尚未连接" },
    closed: { "en-US": "The official window has closed.", "zh-CN": "官方窗口已关闭" },
    failed: { "en-US": "The board request failed.", "zh-CN": "看板请求失败" },
    timeout: { "en-US": "Board request timed out: {channel}", "zh-CN": "看板请求超时：{channel}" },
    unsupported: {
        "en-US": "The official window doesn’t support the module {name}.",
        "zh-CN": "官方窗口不支持模块 {name}",
    },
});

export const bridgeDiagnostics = pairDiagnostics(bridgeIssue, (key) => bridgeReason(key));

export function bridgeDetail(source: string) {
    if (source.startsWith(bridgePrefix.timeout))
        return bridgeReason("timeout", { channel: source.slice(bridgePrefix.timeout.length) });
    if (source.startsWith(bridgePrefix.unsupported))
        return bridgeReason("unsupported", { name: source.slice(bridgePrefix.unsupported.length) });
    return undefined;
}
