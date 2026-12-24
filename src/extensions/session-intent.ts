import { storageIssue } from "../i18n/wire/storage.js";
import { object } from "../object.js";
import { boardStates } from "./placement.js";

export const sessionIntents = [
    "save-note",
    "edit-defer-reason",
    "defer",
    "resume-automatic",
] as const;
export type SessionIntent = (typeof sessionIntents)[number];

export function readSessionIntent(value: unknown): SessionIntent {
    const input = object<"intent" | "state" | "deferReason" | "note">(value);
    if (input && Object.hasOwn(input, "cloudState")) throw new Error(storageIssue.parameters);
    const intent = input?.intent;
    if (input && intent === "edit-defer-reason") {
        if (
            Object.hasOwn(input, "state") ||
            input.note !== undefined ||
            !validText(input.deferReason)
        )
            throw new Error(storageIssue.defer);
        return intent;
    }
    if (intent !== "save-note" && intent !== "defer" && intent !== "resume-automatic")
        throw new Error(storageIssue.intent);
    if (
        !input ||
        Object.hasOwn(input, "state") ||
        (input.note !== undefined && !validText(input.note)) ||
        (input.deferReason !== undefined && (intent !== "defer" || !validText(input.deferReason)))
    )
        throw new Error(storageIssue.parameters);
    return intent;
}

function validText(value: unknown): value is string {
    return typeof value === "string" && [...value].length <= 2000;
}

export const cloudStates = boardStates;
export type CloudState = (typeof cloudStates)[number];
export function isCloudState(value: unknown): value is CloudState {
    return cloudStates.some((state) => state === value);
}

export function readCloudIntent(input: object) {
    const { cloudState, ...rest } = object<"intent" | "cloudState" | "deferReason">(input) ?? {};
    if (rest.intent !== "set-cloud-state") return { intent: readSessionIntent(input) };
    if (!isCloudState(cloudState)) throw new Error(storageIssue.cloudState);
    readSessionIntent({ ...rest, intent: cloudState === "deferred" ? "defer" : "save-note" });
    return { intent: "set-cloud-state" as const, cloudState };
}
