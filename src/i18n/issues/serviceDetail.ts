import { messages } from "../core.js";
import { serviceWire } from "../wire/serviceDetail.js";
import { serviceHistoryDiagnostics } from "./serviceHistory.js";

const text = messages({
    wait: {
        "en-US": "{reason} Wait for a session update or select “Check again”.",
        "zh-CN": "{reason}。等待会话变化，或点击「重新核对」。",
    },
    pages: {
        "en-US": {
            one: "The session list reached the limit of {count} page.",
            other: "The session list reached the limit of {count} pages.",
        },
        "zh-CN": { other: "会话列表达到分页上限（{count} 页）" },
    },
    history: {
        "en-US": {
            one: "History is temporarily unavailable for {count} session.",
            other: "History is temporarily unavailable for {count} sessions.",
        },
        "zh-CN": { other: "{count} 个会话的历史暂不可读" },
    },
    archive: {
        "en-US": "The archive result is still unconfirmed: {reason}",
        "zh-CN": "归档结果仍无法核对：{reason}",
    },
    ambiguous: {
        "en-US": "Session restored. Current location: {detail}",
        "zh-CN": "会话已恢复，当前位置 {detail}",
    },
    restored: {
        "en-US": "Session restored to {section}. {reason}",
        "zh-CN": "会话已恢复，当前位置 {section}。{reason}",
    },
});

const historyReasons = new Map(serviceHistoryDiagnostics);

function quantity(key: "history" | "pages", digits: string) {
    const count = Number(digits);
    if (Number.isSafeInteger(count) && count > 0 && String(count) === digits)
        return text(key, { count });
    return undefined;
}

export function serviceDetail(source: string, lookup: (reason: string) => string) {
    const nested = (reason: string) =>
        reason.startsWith(serviceWire.archive) || reason.startsWith(serviceWire.restored)
            ? reason
            : lookup(reason);
    if (source.endsWith(serviceWire.wait)) {
        const reason = historyReasons.get(source.slice(0, -serviceWire.wait.length));
        return reason ? text("wait", { reason: reason() }) : undefined;
    }
    if (source.startsWith(serviceWire.pages) && source.endsWith(serviceWire.pageSuffix))
        return quantity(
            "pages",
            source.slice(serviceWire.pages.length, -serviceWire.pageSuffix.length),
        );
    if (source.endsWith(serviceWire.history))
        return quantity("history", source.slice(0, -serviceWire.history.length));
    if (source.startsWith(serviceWire.archive)) {
        const reason = source.slice(serviceWire.archive.length);
        if (reason) return text("archive", { reason: nested(reason) });
    }
    return restored(source, nested);
}

function restored(source: string, nested: (reason: string) => string) {
    if (source.startsWith(serviceWire.restored)) {
        const at = source.indexOf(serviceWire.separator, serviceWire.restored.length);
        if (at > serviceWire.restored.length) {
            const reason = source.slice(at + serviceWire.separator.length);
            const rendered = nested(reason);
            if (reason.includes(serviceWire.separator) && reason === rendered)
                return text("ambiguous", { detail: source.slice(serviceWire.restored.length) });
            return text("restored", {
                section: source.slice(serviceWire.restored.length, at),
                reason: rendered,
            });
        }
    }
    return undefined;
}
