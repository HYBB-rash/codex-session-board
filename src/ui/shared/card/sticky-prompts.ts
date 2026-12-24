import { stickyHint } from "../../../i18n/edit-card.js";
import { type SessionAccess, sessionPreferenceKey } from "../../session.js";
import {
    loadStickyChoices,
    rememberChoice,
    saveStickyChoices,
    stickyHash,
} from "./sticky-preferences.js";

const prompts = [
    "why",
    "reminder",
    "deferred",
    "waiting",
    "tomorrow",
    "reply",
    "break",
    "when",
    "hint",
    "missing",
    "pause",
    "later",
    "timing",
    "resume",
    "brief",
    "first",
    "today",
    "note",
] as const;

const storageKey = "enhancer:sticky-prompts:v1";
const indices = prompts.map((_, index) => index);
const recent: number[] = [];
let choices: Map<number, number> | undefined;

function promptFor(card: SessionAccess) {
    choices ??= loadStickyChoices(storageKey, indices);
    const id = stickyHash(sessionPreferenceKey(card));
    return { id, index: choices.get(id) ?? id % prompts.length, choices };
}

export function stickyPrompt(card: SessionAccess) {
    return stickyHint(prompts[promptFor(card).index] ?? prompts[0]);
}

export function chooseStickyPrompt(card: SessionAccess) {
    const { id, index: previous, choices } = promptFor(card);
    const options = indices.filter((index) => index !== previous && !recent.includes(index));
    const next = options[Math.floor(Math.random() * options.length)];
    if (next === undefined) return;
    recent.push(next);
    if (recent.length > 5) recent.shift();
    rememberChoice(choices, id, next);
    saveStickyChoices(storageKey, choices);
}
