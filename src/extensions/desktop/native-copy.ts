import type { ProductMode } from "./product-mode.js";

export const nativeModeTitles: ReadonlyMap<string, ProductMode> = new Map([
    ["ChatGPT", "work"],
    ["ChatGPT Work", "work"],
    ["ChatGPT 工作", "work"],
    ["Codex", "codex"],
]);

const modePrefixes = [
    /^(?:switch mode,\s*current mode|switch mode|current mode|current|mode)\s*[:：]\s*$/i,
    /^switch mode\s+$/i,
    /^(?:切换模式[，,]\s*当前(?:模式)?|切换模式|当前模式|当前|模式)\s*[:：]\s*$/,
];

export function nativeModeCaption(label: string | null, title: string) {
    if (!label?.endsWith(title)) return false;
    const prefix = label.slice(0, -title.length).trimStart();
    return modePrefixes.some((pattern) => pattern.test(prefix));
}

export function nativeCaptionTitle(label: string | null, expected: ProductMode) {
    for (const [title, mode] of nativeModeTitles)
        if (mode === expected && nativeModeCaption(label, title)) return title;
    return undefined;
}

export const nativeSessionHeadings = ["Projects", "Recents", "项目", "最近"] as const;

const stopLabels = {
    codex: /^(?:Stop|Stop response|Interrupt|停止|停止响应|停止回复|停止生成|中断)$/i,
    work: /^(?:Stop|Stop response|Stop generating|停止|停止回复|停止生成|停止回答|停止响应)$/i,
} satisfies Record<ProductMode, RegExp>;

export function nativeStopLabel(source: ProductMode, label: string | null) {
    return label !== null && stopLabels[source].test(label);
}
