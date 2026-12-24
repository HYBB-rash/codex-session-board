import { cloudIssue } from "../../i18n/wire/cloud.js";
import { cloudRouteMarkers } from "./cloud.js";
import {
    activeConversationMarkers,
    archiveIdentityMarkers,
    archiveOwnerMarkers,
} from "./cloud-archive.js";
import type { LoadedConversationAtoms } from "./cloud-loaded-activity.js";
import { nativeCloudMarkers } from "./cloud-native-actions.js";
import {
    type DesktopModules,
    dependency,
    exported,
    legacyExports,
    mappedExports,
} from "./native-modules.js";

function branchSignature(modules: DesktopModules) {
    return [
        dependency(modules, "fwnP"),
        dependency(modules, "p0Ph"),
        dependency(modules, "PFzG"),
        "cK:()=>",
        "q4:()=>",
        "Wf:()=>",
    ];
}
const branchNames = {
    jS: "C",
    fl: "f",
    xG: "N",
    mD: "Y",
    Jv: "a",
    Od: "v",
    H: "cK",
    iU: "R",
    uh: "u",
    zn: "S",
    fY: "YK",
    LT: "q4",
    i4: "i",
    rG: "K",
    F1: "Wf",
    r4: "r",
    Wb: "W",
    HZ: "H",
    gh: "d",
} satisfies Record<Exclude<keyof LoadedConversationAtoms, "Dm" | "MS" | "R1" | "stopping">, string>;

function cloudBranch(modules: DesktopModules): LoadedConversationAtoms {
    return (
        mappedExports(modules, "Kktf", branchSignature(modules), branchNames) ??
        legacyExports(
            modules,
            [
                "jS:()=>",
                "jT:()=>",
                "BC:()=>",
                "qG:()=>",
                "Lk:()=>",
                "Jv:()=>",
                "Od:()=>",
                "H:()=>",
                "iU:()=>",
            ],
            false,
        )
    );
}

export function cloudActivityAtoms(modules: DesktopModules): LoadedConversationAtoms {
    const branch = cloudBranch(modules);
    const messages: LoadedConversationAtoms =
        mappedExports(modules, "p0Ph", ["generation:", "listed:", "latestMessageId:", "D:", "M:"], {
            Dm: "D",
            MS: "M",
        }) ?? legacyExports(modules, ["Dm:", "MS:", "QJ:", "Zv:", "wb:", "f4:", "s6:"], false);
    const attempts: LoadedConversationAtoms =
        mappedExports(
            modules,
            "PFzG",
            [dependency(modules, "aFoA"), "R:", "Z:", "i:", "_:function("],
            { R1: "R" },
        ) ?? legacyExports(modules, ["Mb:", "PH:", "R1:", "Z6:", "i4:", "yI:"], false);
    const stop = mappedExports(
        modules,
        "PFzG",
        [dependency(modules, "aFoA"), "M:", "P:", "R:", "Z:", "i:", "_:function("],
        { stopping: "P" },
    );
    return Object.assign({}, branch, { Dm: messages.Dm, MS: messages.MS, R1: attempts.R1 }, stop);
}

export function loadedTrail(modules: DesktopModules) {
    const trail: { trail?: unknown } | undefined = mappedExports(
        modules,
        "CTBG",
        [dependency(modules, "Kktf"), "current_node:", "mapping:", "follow-up", "P:()=>"],
        { trail: "P" },
        true,
    );
    return trail?.trail;
}

export function draftServerAtom(modules: DesktopModules) {
    const identity: LoadedConversationAtoms =
        mappedExports(modules, "Kktf", branchSignature(modules), { jS: branchNames.jS }) ??
        legacyExports(modules, ["jS:()=>", "jT:()=>", "BC:()=>", "qG:()=>", "Lk:()=>"], false);
    return identity.jS;
}

function currentOperation(modules: DesktopModules, markers: string[]) {
    if (markers === cloudRouteMarkers)
        return mappedExports(
            modules,
            "jAnS",
            ["temporary-chat", "fromChatGptFirstSend", "workTurnVisit", "m:()=>"],
            { mv: "m" },
        );
    if (markers === nativeCloudMarkers)
        return mappedExports(
            modules,
            "QmkR",
            [
                '"chatgpt-archived-conversations"',
                '"archived"',
                '"undone"',
                '"/conversation/id/{conversation_id}/rename"',
                "lockedProjectId:",
                "assertRequestCurrent:",
                "is_archived:!1",
                "M:()=>",
                "$6:()=>",
                modules.ids ? "wt:async function({scope:" : "W:()=>",
            ],
            { Ad: "A", Nw: modules.ids ? "wt" : "W", iG: "$6", V6: "m", oi: "o", tx: "M" },
        );
    if (markers === activeConversationMarkers)
        return mappedExports(
            modules,
            "eKlv",
            ["renameActiveChatGptConversation:", "chatGptConversationQueryById$", "V:"],
            { Vv: "V" },
        );
    if (markers === archiveOwnerMarkers)
        return mappedExports(modules, "sfmI", ["is_temporary_chat", "owner?.user_id", "e:"], {
            eZ: "e",
        });
    if (markers === archiveIdentityMarkers)
        return mappedExports(modules, "SPnB", [...archiveIdentityMarkers, "K:()=>", "M:()=>"], {
            Kw: "K",
            MS: "M",
        });
    return null;
}

export function cloudOperation(modules: DesktopModules, markers: string[], required = true) {
    const resolved = currentOperation(modules, markers);
    if (resolved === null) return exported(modules, markers, required);
    if (!resolved) return legacyExports(modules, markers, required);
    for (const method of ["Ad", "Nw", "iG", "tx", "Vv", "eZ", "mv"]) {
        if (Object.hasOwn(resolved, method) && typeof resolved[method] !== "function") {
            if (!required) return {};
            throw new Error(cloudIssue.invalidActions);
        }
    }
    return resolved;
}
