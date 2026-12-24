import { createHash } from "node:crypto";
import { parseSync, Visitor, visitorKeys } from "oxc-parser";

export const capabilityMarkers = {
    modeSelection: ['?"work":"codex"', "{get:", "==="],
    modePreference: [
        "CodexSettingsWorkModeSelected",
        "conversationDetailMode",
        "previousWorkMode:",
    ],
    modeCommands: ["chat-search-command-menu", '"keyboard_shortcut"', "isActive:", "lastIndexOf("],
    desktopProjects: ["THREAD_PROJECT_ASSIGNMENTS", "LOCAL_PROJECTS", "REMOTE_PROJECTS"],
    desktopDrafts: ["draft-thread-identities-v1", "getThreadScopeRouteId:"],
    hostMessages: ["dispatchHostMessage(", "mcp-request-delivery"],
    remoteConnections: [
        "remoteSshConnections:",
        "remoteWslConnections:",
        "oneToOnePairingInAppEnabled:",
    ],
    sideChats: ["retainOnWrite:", "new Set", ".resolve(", ".delete("],
    threadHost: ["managerHostId??null", "conversationHostId", '??"local"'],
    cloudIdentity: [
        "chatGptAuthenticatedAccountId$",
        "chatGptAuthenticatedUserId$",
        "hasChatGptToken",
    ],
    cloudBranch: [
        '"client_stopped"',
        '"initial-history"',
        '"model_editable_context"',
        '"finished_successfully"',
    ],
    cloudMessages: ["generation:", "listed:", "latestMessageId:"],
    cloudAttempts: [".d(", ",{},{", ".u,", "{get:", "??", ".set(", "=>!1", "=>null", "null!="],
    cloudTrail: ["current_node:", "mapping:", "follow-up", "promptMessageId"],
    cloudRoute: ["temporary-chat", "fromChatGptFirstSend", "workTurnVisit"],
    cloudActions: [
        "chatgpt-archived-conversations",
        '"archived"',
        '"undone"',
        "/conversation/id/{conversation_id}/rename",
    ],
    composer: ["composer.submitButtonTooltip.send", "submitTarget", "getPersistedText"],
    draftIdentity: ["sitePreviewDraft", ".homeDraftClientThreadId=", ".get("],
    automaticSubmission: ["ownMessageTiming", "registerSubmitHandler", "submitTarget"],
    attachmentPicker: ["getAppshot", "executionTargetHostId", "addPickedFiles"],
    annotation: ["artifact-annotation-direct-submit", "submitTarget"],
    model: ["modelSettingsPersistAsDefault"],
    collaboration: ["getModeForSelection", "setSelectedMode", "collaborationMode"],
    permission: ["inheritDefaultPermissions", "setPermissionProfileId"],
    environment: ["selectionsByWorkspace", "resetSelection", "defaultEnvironment"],
    nativeRouter: ["getBlocker", "getFetcher", "historyAction", "subscribe"],
    routerProvider: ["RouterProvider", "flushSync", "subscribe"],
    draftPromotion: ["pendingChatStart", "submittedThreadId"],
    nativeConversationFocus: ["data-app-shell-focus-area", "data-app-shell-main-surface"],
    activePage: ["data-app-shell-active-page", "data-app-shell-workspace"],
    rightConversationPane: ["data-app-shell-right-panel-full-width", "data-app-shell-focus-area"],
    conversationSummary: ["data-thread-summary-panel-toggle", "thread-summary-panel-popover"],
    navigationRail: ["data-app-navigation-rail", "data-sidebar-destination"],
    sidebarDestination: ["data-sidebar-destination"],
    taskSidebarScroll: ["data-app-action-sidebar-scroll"],
    taskSidebarSections: ["data-app-action-sidebar-section-heading"],
    taskSidebarRows: ["data-app-action-sidebar-thread-row", "data-app-action-sidebar-thread-id"],
    sidebarSectionState: ["sidebar-accountless-section-order-v1", "threadHostId", "wasPinned"],
    shellWorkspace: ["data-app-shell-workspace", "data-app-shell-page-sidebar"],
    conversationFrame: ['"data-app-shell-workspace-row":', '"data-app-shell-frame":'],
    composerOverlay: ['"data-composer-overlay-floating-ui":'],
    conversationLayout: ["data-app-shell-main-surface", "data-app-shell-main-content-layout"],
    conversationSurface: ['"data-app-shell-main-surface":'],
    conversationTitlebar: ['"data-app-shell-titlebar":'],
    timelineScrollMarker: ['"data-app-action-timeline-scroll"'],
    taskSidebarScrollOwner: [".sidebarScroll", "data-app-shell-page-sidebar"],
    taskSidebarSectionOwner: [".sidebarSection("],
    taskSidebarRowOwner: [".sidebarThreadRow("],
    mainTimeline: [".rW.timelineScroll", "data-mcp-app-scroll-host"],
    conversationIdentity: ["data-above-composer-conversation-id"],
};

const additionalMarkers = [
    "data-app-action-sidebar-select-project",
    "data-app-action-sidebar-project-show-all-toggle",
    "data-app-shell-frame",
    "data-app-shell-active-page",
    "data-app-shell-focus-area",
    "data-app-shell-main-titlebar",
    "data-app-shell-right-panel-full-width",
    "data-app-action-sidebar-section",
    "data-app-action-sidebar-thread-host-id",
    "data-thread-opening-skeleton",
    "data-thread-find-composer",
    "data-thread-find-target",
    "data-thread-summary-panel-toggle",
    "sidebar-accountless-section-order-v1",
    "ComposerContent",
    "imageAttachments",
    "fileAttachments",
    "followUpGesture",
    "useCollaborativeMode",
    "__webpack_require__",
    "__webpack_modules__",
    "__rspack_esm_runtime",
    "protocol.handle",
    "handleWithAssets",
    "webview/assets",
];
const markers = new Set([...Object.values(capabilityMarkers).flat(), ...additionalMarkers]);

export function markerLocations(source, start, end) {
    const text = source.slice(start, end);
    return Object.fromEntries(
        [...markers].flatMap((marker) => {
            const offsets = [];
            for (
                let index = text.indexOf(marker);
                index >= 0;
                index = text.indexOf(marker, index + marker.length)
            )
                offsets.push(start + index);
            return offsets.length ? [[marker, offsets]] : [];
        }),
    );
}

export function rolesFor(source) {
    return Object.entries(capabilityMarkers).flatMap(([role, required]) =>
        required.every((marker) => source.includes(marker)) ? [role] : [],
    );
}

function name(node, computed = false) {
    if (!computed && node?.type === "Identifier") return node.name;
    if (node?.type === "Literal" && ["string", "number"].includes(typeof node.value))
        return String(node.value);
}

function objectKeys(node, exports, markUnresolved) {
    if (node?.type !== "ObjectExpression") {
        if (node) markUnresolved("dynamic export definitions", node);
        return;
    }
    for (const property of node.properties) {
        const key = name(property.key, property.computed);
        if (key === undefined) markUnresolved("dynamic export name", property);
        else exports.add(key);
    }
}

function loaderCall(node, loader, exportArgument, dependencies, exports, markUnresolved) {
    const { callee, arguments: args } = node;
    if (callee.type === "Identifier" && callee.name === loader) {
        const dependency = name(args[0], true);
        if (dependency === undefined) markUnresolved("dynamic module dependency", node);
        else dependencies.add(dependency);
        return;
    }
    if (callee.type !== "MemberExpression" || callee.object.name !== loader) return;
    if (name(callee.property, callee.computed) !== "d" || args[0]?.name !== exportArgument) return;
    for (const definitions of args.slice(1)) objectKeys(definitions, exports, markUnresolved);
}

function assignedExport(node, exportArgument, exports, markUnresolved) {
    const { left } = node;
    if (left.type !== "MemberExpression" || left.object.name !== exportArgument) return;
    const key = name(left.property, left.computed);
    if (key === undefined) markUnresolved("dynamic export name", left);
    else exports.add(key);
}

export function structureHash(node) {
    const hash = createHash("sha256");
    function visit(current) {
        if (!current) return;
        hash.update(`${current.type}:${current.operator ?? ""}:${current.kind ?? ""}(`);
        const flags = ["computed", "optional", "async", "generator"].filter(
            (flag) => current[flag],
        );
        hash.update(flags.join(","));
        for (const key of visitorKeys[current.type] ?? []) {
            const child = current[key];
            if (Array.isArray(child)) child.forEach(visit);
            else visit(child);
        }
        hash.update(")");
    }
    visit(node);
    return hash.digest("hex");
}

function factoryMetadata(factory) {
    const loader = name(factory.params[2]);
    const exportArgument = name(factory.params[1]);
    const exports = new Set();
    const dependencies = new Set();
    const unresolved = [];
    const markUnresolved = (reason, { start, end }) => unresolved.push({ reason, start, end });
    if (loader === undefined) markUnresolved("factory loader parameter unavailable", factory);
    if (exportArgument === undefined)
        markUnresolved("factory exports parameter unavailable", factory);
    const nestedScopes = [
        "FunctionDeclaration",
        "FunctionExpression",
        "ArrowFunctionExpression",
        "CatchClause",
    ];
    let depth = 0;
    new Visitor({
        ...Object.fromEntries(
            nestedScopes.flatMap((type) => [
                [type, () => depth++],
                [`${type}:exit`, () => depth--],
            ]),
        ),
        CallExpression(node) {
            if (depth === 0 && loader !== undefined)
                loaderCall(node, loader, exportArgument, dependencies, exports, markUnresolved);
        },
        AssignmentExpression(node) {
            if (depth === 0 && exportArgument !== undefined)
                assignedExport(node, exportArgument, exports, markUnresolved);
        },
        ImportExpression(node) {
            const dependency = name(node.source, true);
            if (dependency === undefined) markUnresolved("dynamic ECMAScript import", node);
            else dependencies.add(`import:${dependency}`);
        },
    }).visit(factory);
    return {
        exports: [...exports].sort(),
        dependencies: [...dependencies].sort(),
        structureSha256: structureHash(factory),
        unresolved,
    };
}

function moduleTables(program) {
    return program.body
        .flatMap((statement) => statement.declaration?.declarations ?? [])
        .filter(({ id }) => id.name === "__webpack_modules__");
}

function entryTables(program, exported, unresolved) {
    const declarations = program.body.flatMap((node) => node.declarations ?? []);
    const alias = declarations.find(({ id }) => id.name === exported)?.init;
    const loader = alias?.type === "Identifier" ? alias.name : exported;
    const assignments = program.body
        .flatMap(({ expression }) =>
            expression?.type === "SequenceExpression" ? expression.expressions : [expression],
        )
        .filter(
            (node) =>
                node?.type === "AssignmentExpression" &&
                node.operator === "=" &&
                node.left.type === "MemberExpression" &&
                node.left.object.name === loader &&
                name(node.left.property, node.left.computed) === "m",
        );
    if (!assignments.length) return [];
    const target = assignments[0].right;
    const tables = declarations.filter(
        ({ id }) => target.type === "Identifier" && id.name === target.name,
    );
    if (assignments.length === 1 && tables.length === 1) return tables;
    unresolved.push({ reason: "ambiguous or dynamic renderer module table" });
    return [];
}

function factoryNode(property) {
    let value = property.value;
    while (value?.type === "ParenthesizedExpression") value = value.expression;
    if (["FunctionExpression", "ArrowFunctionExpression"].includes(value?.type)) return value;
}

function attemptAtoms({ exports, unresolved }) {
    if (unresolved.length) return false;
    return [
        ["Mb", "PH", "R1", "Z6", "_X", "i4", "it", "yI"],
        ["M", "P", "R", "U", "Z", "_", "i", "y"],
        ["M", "N", "P", "R", "U", "Z", "_", "i", "y"],
    ].some(
        (names) => names.length === exports.length && names.every((key) => exports.includes(key)),
    );
}

function indexTable(declaration, source, { knownIds, factories, unresolved }) {
    if (declaration.init?.type !== "ObjectExpression") {
        unresolved.push({
            reason: "non-object module table",
            start: declaration.start,
            end: declaration.end,
        });
        return;
    }
    for (const property of declaration.init.properties) {
        const { start, end } = property;
        const id = name(property.key, property.computed);
        const factory = property.kind === "init" && factoryNode(property);
        if (id === undefined || !factory) {
            unresolved.push({ reason: "non-static module key or factory", start, end });
            continue;
        }
        const hints = rolesFor(source.slice(start, end));
        if (!hints.length && !knownIds.has(id)) continue;
        const metadata = factoryMetadata(factory);
        const roles = hints.filter((role) => role !== "cloudAttempts" || attemptAtoms(metadata));
        if (!roles.length && !knownIds.has(id)) continue;
        factories.push({
            id,
            start,
            end,
            roles,
            markers: markerLocations(source, start, end),
            ...metadata,
        });
    }
}

export function parseResource(entry, source, knownIds, standalone) {
    const parsed = parseSync(entry, source);
    const unresolved = parsed.errors.map(({ message, labels }) => ({ reason: message, labels }));
    const factories = [];
    const maps = parsed.comments.flatMap(({ value }) => {
        const reference = /^[#@]\s*sourceMappingURL=(\S+)/.exec(value.trim())?.[1];
        return reference === undefined ? [] : [reference];
    });
    if (unresolved.length) return { factories, unresolved, maps, rendererEntry: false };
    const loader = parsed.module.staticExports
        .flatMap(({ entries }) => entries)
        .find(({ exportName }) => exportName.name === "__webpack_require__");
    const rendererEntry = Boolean(loader && source.includes("__rspack_esm_runtime"));
    if (!standalone) {
        const tables = rendererEntry
            ? entryTables(parsed.program, loader.localName.name, unresolved)
            : moduleTables(parsed.program);
        if (!tables.length && rolesFor(source).length)
            unresolved.push({ reason: "no recognized __webpack_modules__ table" });
        for (const table of tables) indexTable(table, source, { knownIds, factories, unresolved });
    }
    return {
        factories,
        unresolved,
        maps,
        rendererEntry,
        imports: parsed.module.staticImports.map(({ moduleRequest }) => moduleRequest.value),
        exports: parsed.module.staticExports.flatMap(({ entries }) =>
            entries.flatMap(({ exportName }) =>
                exportName.name === null ? [] : [exportName.name],
            ),
        ),
        ...(standalone || rendererEntry ? { structureSha256: structureHash(parsed.program) } : {}),
    };
}
