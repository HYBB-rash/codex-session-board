export interface DesktopModules {
    (key: string): Record<string, unknown>;
    m: Record<string, { toString(): string }>;
    c?: Record<string, { exports?: Record<string, unknown> }>;
}

export function mappedExports(
    modules: DesktopModules,
    id: string,
    markers: readonly string[],
    names: Record<string, string>,
    loadedOnly = false,
): Record<string, unknown> | undefined {
    const source = modules.m[id]?.toString();
    if (!source || !markers.every((marker) => source.includes(marker))) return;
    const native = loadedOnly ? modules.c?.[id]?.exports : modules(id);
    if (!native) return;
    const result: Record<string, unknown> = {};
    for (const [key, name] of Object.entries(names)) {
        if (!Object.hasOwn(native, name) || native[name] == null) return;
        result[key] = native[name];
    }
    return result;
}

export function exported(
    modules: DesktopModules,
    markers: string[],
    required = true,
): Record<string, unknown> {
    const keys = Object.keys(modules.m).filter((key) => {
        const source = modules.m[key]?.toString() ?? "";
        return markers.every((marker) => source.includes(marker));
    });
    if (keys.length !== 1 || keys[0] === undefined) {
        if (!required) return {};
        throw new Error("This desktop build does not expose the required sidebar operation");
    }
    return modules(keys[0]);
}

export function sidebarMode(modules: DesktopModules) {
    return (
        mappedExports(modules, "pasN", ['"qixt"', "derived$(", '?"work":"codex"', "{l:"], {
            lP: "l",
        }) ??
        exported(
            modules,
            ["sidebarProductModeAccountKey:", "sidebarProductMode:", "lP:", '?"work":"codex"'],
            false,
        )
    );
}

export function modeCommands(modules: DesktopModules) {
    return (
        mappedExports(
            modules,
            "q3HK",
            [
                "chat-search-command-menu",
                '"keyboard_shortcut"',
                "isActive:",
                "lastIndexOf(",
                "Z:function",
                "z:function",
                "a:function",
            ],
            { aP: "a", Zu: "Z", zf: "z" },
        ) ??
        exported(
            modules,
            ["chat-search-command-menu", '"keyboard_shortcut"', "aP:function", "zf:function"],
            false,
        )
    );
}
