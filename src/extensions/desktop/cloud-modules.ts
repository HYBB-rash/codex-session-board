import type { LoadedConversationAtoms } from "./cloud-loaded-activity.js";
import { type DesktopModules, exported, mappedExports } from "./native-modules.js";

const branchSignature = ['"fwnP"', '"p0Ph"', '"PFzG"', "cK:()=>", "q4:()=>", "Wf:()=>"];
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
} satisfies Record<Exclude<keyof LoadedConversationAtoms, "Dm" | "MS" | "R1">, string>;

function cloudBranch(modules: DesktopModules): LoadedConversationAtoms {
    return (
        mappedExports(modules, "Kktf", branchSignature, branchNames) ??
        exported(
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
        }) ?? exported(modules, ["Dm:", "MS:", "QJ:", "Zv:", "wb:", "f4:", "s6:"], false);
    const attempts: LoadedConversationAtoms =
        mappedExports(modules, "PFzG", ['"aFoA"', "R:", "Z:", "i:", "_:function("], { R1: "R" }) ??
        exported(modules, ["Mb:", "PH:", "R1:", "Z6:", "i4:", "yI:"], false);
    return Object.assign({}, branch, { Dm: messages.Dm, MS: messages.MS, R1: attempts.R1 });
}

export function loadedTrail(modules: DesktopModules) {
    const trail: { trail?: unknown } | undefined = mappedExports(
        modules,
        "CTBG",
        ['"Kktf"', "current_node:", "mapping:", "follow-up", "P:()=>"],
        { trail: "P" },
        true,
    );
    return trail?.trail;
}

export function draftServerAtom(modules: DesktopModules) {
    const identity: LoadedConversationAtoms =
        mappedExports(modules, "Kktf", branchSignature, { jS: branchNames.jS }) ??
        exported(modules, ["jS:()=>", "jT:()=>", "BC:()=>", "qG:()=>", "Lk:()=>"], false);
    return identity.jS;
}
