export function chooseCommandLocale(
    {
        matchLocale,
        resolveLocale,
    }: Pick<typeof import("../core.js"), "matchLocale" | "resolveLocale">,
    env: NodeJS.ProcessEnv,
    system: string,
) {
    const {
        LC_ALL,
        LC_MESSAGES,
        LANG,
        LANGUAGE,
        CODEX_ENHANCER_LANGUAGE,
        CODEX_ENHANCER_UI_LANGUAGES: native,
    } = env;
    const posix = LC_ALL || LC_MESSAGES || LANG;

    const preferred = !native && !/^(?:C|POSIX)(?:\.|$)/i.test(posix ?? "") ? LANGUAGE : undefined;
    return resolveLocale(matchLocale(CODEX_ENHANCER_LANGUAGE), undefined, [
        ...(native || preferred || "").split(":"),
        posix || system,
    ]);
}

export function installMessages({ messages }: Pick<typeof import("../core.js"), "messages">) {
    return messages({
        nodeOutput: {
            "en-US": "The compiler did not produce the JavaScript files for Node.js.",
            "zh-CN": "编译器未生成供 Node.js 使用的 JavaScript 文件。",
        },
        retired: {
            "en-US":
                "The old installer has been retired. Keep the original data and use the separate recovery tool to review it.",
            "zh-CN": "旧安装入口已停用。请保留旧数据，使用独立恢复工具盘点。",
        },
        official: {
            "en-US":
                "Installation requires the official desktop window. Keep your old data and check it with the separate recovery tool.",
            "zh-CN": "仅支持官方窗口安装。保留旧数据并使用独立恢复工具核对。",
        },
        unsupported: {
            "en-US": "npm run install supports macOS and Fedora x86_64.",
            "zh-CN": "npm run install 支持 macOS 和 Fedora x86_64。",
        },
    });
}
