import { basename } from "node:path";

const capabilities = {
    "native-modes": {
        roles: ["modeSelection", "modePreference", "modeCommands"],
        rerun: ["three choices", "native command", "shortcut", "reselect", "guard", "teardown"],
    },
    "native-workspace": {
        roles: [
            "desktopProjects",
            "desktopDrafts",
            "hostMessages",
            "remoteConnections",
            "sideChats",
            "threadHost",
        ],
        rerun: ["project and draft ownership", "host access", "side chat routing"],
    },
    "cloud-execution": {
        roles: ["cloudIdentity", "cloudBranch", "cloudMessages", "cloudAttempts", "cloudTrail"],
        rerun: ["identity change", "branch replacement", "attempt and completion readback"],
    },
    "cloud-operations": {
        roles: ["cloudRoute", "cloudActions"],
        rerun: ["open", "rename", "native confirmation and cancellation", "archive and undo"],
    },
    "sidebar-entry": {
        roles: ["rendererEntry", "navigationRail", "sidebarDestination"],
        rerun: ["first entry", "native destination", "collapsed and expanded sidebar"],
    },
    "task-sidebar-surface": {
        roles: [
            "taskSidebarScroll",
            "taskSidebarSections",
            "taskSidebarRows",
            "taskSidebarScrollOwner",
            "taskSidebarSectionOwner",
            "taskSidebarRowOwner",
        ],
        rerun: ["replace native section visibility", "remount", "hide and show", "release"],
    },
    "sidebar-section-state": {
        roles: ["sidebarSectionState"],
        rerun: ["read native sections", "move a session and read back"],
    },
    "conversation-navigation": {
        roles: [
            "nativeRouter",
            "routerProvider",
            "navigationRail",
            "draftPromotion",
            "conversationIdentity",
        ],
        rerun: ["owned open", "first message promotion", "user navigation", "archive fallback"],
    },
    "conversation-layout": {
        roles: [
            "shellWorkspace",
            "conversationFrame",
            "conversationSurface",
            "conversationTitlebar",
            "timelineScrollMarker",
            "composerOverlay",
            "nativeConversationFocus",
            "activePage",
            "rightConversationPane",
            "conversationSummary",
        ],
        rerun: [
            "pinned summary, subagent details and full-width pane",
            "sidebar animation, zoom, splitter drag and wheel input",
            "composer popup Escape before overlay dismissal",
            "native page and board return after persistent frame drift",
            "float, expand and restore",
            "focus return",
            "host rerender",
            "window release",
            "ordinary session",
        ],
    },
    "open-and-ready": {
        roles: ["startup", "rendererEntry", "composer", "draftIdentity"],
        rerun: ["open editor on the owning route", "ready before interaction", "two windows"],
    },
    "native-input": {
        roles: [
            "composer",
            "attachmentPicker",
            "model",
            "collaboration",
            "permission",
            "environment",
        ],
        rerun: [
            "native editing and file mentions",
            "native attachment paste, drop and removal",
            "native model, mode and permission controls",
            "native project and worktree selection",
        ],
    },
    "native-submission": {
        roles: ["composer", "annotation", "automaticSubmission"],
        rerun: [
            "Enter",
            "primary button",
            "automatic submission",
            "annotation direct submission",
            "ordinary conversation submission",
            "one App Server turn per accepted first message",
        ],
    },
    "native-draft-continuity": {
        roles: ["composer", "rendererEntry"],
        rerun: [
            "window reattachment and editor replacement",
            "close the drawer with an unsent draft",
            "edit and submit after reopening",
            "preserve independent native window input",
        ],
    },
};

function location(record) {
    const { archive, entry, id, start, end, sha256, view, confirmations } = record;
    return {
        archive,
        entry,
        id,
        start,
        end,
        sha256,
        view: view.filename,
        ...(confirmations && { confirmations }),
    };
}

function sameResource(left, right) {
    return left.archive === right.archive && left.entry === right.entry;
}

function chunkNumber(row) {
    return /^\d+/.exec(basename(row.entry))?.[0];
}

function candidatesFor(before, role, records) {
    const atOriginal = records.filter((row) => sameResource(before, row) && row.id === before.id);
    if (atOriginal.length)
        return { evidence: "same resource and module identifier", rows: atOriginal };
    const exact = records.filter((row) => row.id === before.id && row.sha256 === before.sha256);
    if (exact.length)
        return { evidence: "same module identifier and original SHA-256", rows: exact };
    const sameId = records.filter((row) => row.id !== null && row.id === before.id);
    const sameChunk = sameId.filter(
        (row) => chunkNumber(row) && chunkNumber(row) === chunkNumber(before),
    );
    if (sameChunk.length)
        return { evidence: "same module identifier and chunk number", rows: sameChunk };
    if (sameId.length) return { evidence: "same module identifier", rows: sameId };
    const roleMatches = records.filter((row) => row.roles.includes(role));
    const exportedComposer = roleMatches.filter((row) => row.exports.includes("ComposerContent"));
    if (before.exports.includes("ComposerContent") && exportedComposer.length)
        return {
            evidence: "same observed ComposerContent export and marker role",
            rows: exportedComposer,
        };
    return { evidence: "marker role only", rows: roleMatches };
}

function setChanges(before, after) {
    return {
        added: after.filter((value) => !before.includes(value)),
        removed: before.filter((value) => !after.includes(value)),
    };
}

function describeChange(before, after) {
    const changes = [];
    if (!sameResource(before, after)) changes.push("resource-moved");
    if (before.id !== after.id) changes.push("module-identifier-changed");
    if (before.structureSha256 !== after.structureSha256) changes.push("syntax-structure-changed");
    if (before.sha256 !== after.sha256) changes.push("original-text-changed");
    if (before.start !== after.start || before.end !== after.end) changes.push("range-changed");
    return {
        changes,
        previousLocatorStillMatches:
            sameResource(before, after) && before.id === after.id && before.sha256 === after.sha256,
        exports: setChanges(before.exports, after.exports),
        dependencies: setChanges(before.dependencies, after.dependencies),
        markers: setChanges(Object.keys(before.markers), Object.keys(after.markers)),
        unresolvedCount: { before: before.unresolved.length, after: after.unresolved.length },
    };
}

function compareRecord(before, role, records) {
    const { evidence, rows } = candidatesFor(before, role, records);
    const base = {
        previous: location(before),
        candidateEvidence: evidence,
        candidates: rows.map(location),
    };
    if (rows.length === 0)
        return {
            ...base,
            status: "missing",
            diagnostic: "No recognizable factory or resource for this role.",
        };
    if (rows.length > 1)
        return {
            ...base,
            status: "ambiguous",
            diagnostic: "Review the listed variants and their loading paths.",
        };
    const comparison = describeChange(before, rows[0]);
    return {
        ...base,
        status: comparison.changes.length ? "changed" : "unchanged",
        ...comparison,
        diagnostic: comparison.previousLocatorStillMatches
            ? "The previous factory text remains in the previous resource. Validate all installation and behavior checks."
            : "Review the candidate factory and repeat the exact binding checks.",
    };
}

export function compareBuildIndexes(reference, candidate) {
    const comparisons = Object.fromEntries(
        Object.entries(capabilities).map(([capability, { roles, rerun }]) => [
            capability,
            {
                buildMatching: roles.map((role) => {
                    const prior = reference.records.filter((row) => row.roles.includes(role));
                    return {
                        role,
                        aliasStatus: "inferred-from-static-evidence",
                        referenceEvidence: reference.roleEvidence?.[role] ?? null,
                        candidateEvidence: candidate.roleEvidence?.[role] ?? null,
                        ...(prior.length
                            ? {
                                  comparisons: prior.map((row) =>
                                      compareRecord(row, role, candidate.records),
                                  ),
                              }
                            : { diagnostic: "Role missing from the reference index." }),
                    };
                }),
                behavior: { status: "requires-runtime-verification", rerun },
            },
        ]),
    );
    return {
        schemaVersion: 1,
        reference: reference.build,
        candidate: candidate.build,
        toolVersions: { reference: reference.tools, candidate: candidate.tools },
        automaticallyEnablesBindings: false,
        unresolvedResources: candidate.resources
            .filter((resource) => resource.unresolved.length)
            .map(({ archive, entry, unresolved }) => ({ archive, entry, unresolved })),
        capabilities: comparisons,
    };
}
