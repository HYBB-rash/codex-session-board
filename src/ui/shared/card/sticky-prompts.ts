import { type SessionAccess, sessionPreferenceKey } from "../../session.js";
import {
    loadStickyChoices,
    rememberChoice,
    saveStickyChoices,
    stickyHash,
} from "./sticky-preferences.js";

const prompts = [
    "先放一放也好，想记下原因吗？",
    "下次回来，想提醒自己什么？",
    "是什么让你决定晚点再做？",
    "等什么有了着落，就能继续？",
    "给明天的自己留句话吧。",
    "等谁的回复，就能接着做了？",
    "先歇一歇，要留个小提示吗？",
    "什么时候再来看看它？",
    "记上几笔，下次就不用猜啦。",
    "还差什么，就能接着做？",
    "为什么决定先停在这儿？",
    "过几天，想记得哪件事？",
    "在等时机，还是在等消息？",
    "下次从哪儿接着做？",
    "为什么先放这儿？几个字就好。",
    "先办好哪件事，再回来继续？",
    "今天先到这儿，想记住什么？",
    "想把哪句提醒贴在这里？",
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
    return prompts[promptFor(card).index] ?? prompts[0];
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
