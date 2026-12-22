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

export function modeExports(
    modules: DesktopModules,
    id: string,
    markers: readonly string[],
    names: Record<string, string>,
    loadedOnly: true,
): Record<string, unknown> | undefined {
    function cache() {
        const loaded = modules.c;
        if (!loaded || !Object.hasOwn(loaded, id)) return;
        const entry = loaded[id];
        if (!entry || !("id" in entry) || entry.id !== id) return;
        return entry.exports;
    }
    function cachedValue(native: Record<string, unknown>, key: string, name: string) {
        const value = Object.getOwnPropertyDescriptor(native, name)?.value;
        if (key === "lP") return value && typeof value === "object" ? value : undefined;
        const arities: Record<string, number> = { aP: 2, Zu: 1, zf: 3 };
        return typeof value === "function" && value.length === arities[key] ? value : undefined;
    }
    if (!loadedOnly || !Object.hasOwn(modules.m, id)) return;
    const source = modules.m[id]?.toString();
    if (!source || !markers.every((marker) => source.includes(marker))) return;
    const native = cache();
    if (!native) return;
    const result: Record<string, unknown> = {};
    for (const [key, name] of Object.entries(names)) {
        if (!Object.hasOwn(native, name)) return;
        const value = cachedValue(native, key, name);
        if (value == null) return;
        result[key] = value;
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

function legacyBinding(modules: DesktopModules, markers: string[], names: Record<string, string>) {
    const ids = Object.keys(modules.m).filter((id) => {
        const source = modules.m[id]?.toString() ?? "";
        return markers.every((marker) => source.includes(marker));
    });
    if (ids.length !== 1 || !ids[0]) return {};
    return modeExports(modules, ids[0], markers, names, true) ?? {};
}

export function sidebarMode(modules: DesktopModules) {
    return (
        modeExports(
            modules,
            "pasN",
            ['"qixt"', "derived$(", '?"work":"codex"', "{l:"],
            {
                lP: "l",
            },
            true,
        ) ??
        legacyBinding(
            modules,
            ["sidebarProductModeAccountKey:", "sidebarProductMode:", "lP:", '?"work":"codex"'],
            { lP: "lP" },
        )
    );
}

export function modeCommands(modules: DesktopModules) {
    return (
        modeExports(
            modules,
            "q3HK",
            [
                'type:"chat-search-command-menu"',
                '"keyboard_shortcut"',
                "isActive:",
                "lastIndexOf(",
                "Z:function",
                "z:function",
                "a:function",
            ],
            { aP: "a", Zu: "Z", zf: "z" },
            true,
        ) ??
        legacyBinding(
            modules,
            [
                'type:"chat-search-command-menu"',
                '"keyboard_shortcut"',
                "aP:function",
                "zf:function",
            ],
            { aP: "aP", Zu: "Zu", zf: "zf" },
        )
    );
}

export function projectAtoms(modules: DesktopModules) {
    const projectKeys = ["THREAD_PROJECT_ASSIGNMENTS", "LOCAL_PROJECTS", "REMOTE_PROJECTS"];
    return (
        mappedExports(
            modules,
            "ndjw",
            [...projectKeys, "SELECTED_PROJECT", "G:()=>", "Z:()=>", "n:()=>"],
            { Gv: "G", Gt: "Z", n8: "n" },
        ) ?? exported(modules, [...projectKeys, "n8:()=>"])
    );
}

export function draftAtoms(modules: DesktopModules) {
    const draft = ["draft-thread-identities-v1", "getThreadScopeRouteId:"];
    return (
        mappedExports(modules, "V3rO", [...draft, '"new-conversation"', "R:()=>", "T:()=>"], {
            RH: "R",
            Tl: "T",
        }) ?? exported(modules, [...draft, "Tl:()=>"], false)
    );
}

export function hostMessages(modules: DesktopModules) {
    const dispatch = ["dispatchHostMessage(e){", "mcp-request-delivery"];
    return (
        mappedExports(modules, "TL6G", [...dispatch, "O:"], { O1: "O" }) ??
        exported(modules, dispatch)
    );
}

export function sidebarSections(modules: DesktopModules) {
    const sections = ["sidebar-accountless-section-order-v1", "threadHostId", "wasPinned"];
    return (
        mappedExports(modules, "jFzS", [...sections, "Q:", "f:", "onPlacementSettled"], {
            QV: "Q",
            f2: "f",
        }) ?? exported(modules, sections, false)
    );
}

export function remoteConnections(modules: DesktopModules) {
    const remote = [
        "remoteSshConnections:",
        "remoteWslConnections:",
        "oneToOnePairingInAppEnabled:",
    ];
    return (
        mappedExports(modules, "kx7U", [...remote, "remoteControlConnections:", "u:"], {
            u8: "u",
        }) ?? exported(modules, [...remote, "u8:"], false)
    );
}

export function sideChatIndex(modules: DesktopModules) {
    const relation = ["retainOnWrite:", "new Set", ".resolve(", ".delete("];
    return (
        mappedExports(modules, "LATD", [...relation, "B:", "I:", "w:function"], {
            parents: "I",
            children: "B",
        }) ??
        mappedExports(modules, "LATD", [...relation, "Bs:", "Is:", "w1:function"], {
            parents: "Is",
            children: "Bs",
        }) ??
        exported(modules, ["Bs:", "O_:", "w1:", "new Map"], false)
    );
}

export function conversationHosts(modules: DesktopModules) {
    const selector = ["managerHostId??null", '??"local"'];
    return (
        mappedExports(modules, "ds4y", [...selector, "conversationHostId", "q:", "s:"], {
            sb: "s",
        }) ?? exported(modules, ["lG:", "qX:", "sb:", ...selector], false)
    );
}
