import { cloudIssue } from "../../i18n/wire/cloud.js";
import { object } from "../../object.js";
import type { CloudDraftTarget } from "./cloud-composer.js";
import { type DesktopModules, mappedExports } from "./native-modules.js";
import type { DesktopScope } from "./world.js";

export type DraftModel = { preferWorkMode?: true };
type Atom = { readonly value: unknown };

const unavailable = cloudIssue.modelUnavailable;

export async function cloudDraftModel(
    modules: DesktopModules,
    scope: DesktopScope,
    mode: CloudDraftTarget["mode"],
    _signal: AbortSignal,
): Promise<DraftModel> {
    if (mode !== "work") throw new Error(unavailable);
    const { workAccess } =
        mappedExports(
            modules,
            "OFP1",
            ["Unrestricted", "work_mode", "l:()=>"],
            { workAccess: "l" },
            true,
        ) ?? {};
    if (!workAccess) throw new Error(unavailable);
    return object<"status">(scope.get(workAccess as Atom))?.status === "allowed"
        ? { preferWorkMode: true }
        : {};
}
