import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseExpressionAt } from "acorn";
import { runInNewContext } from "node:vm";
const file = readFileSync("/usr/lib/chatgpt/resources/webview.asar");
const sha = (b) => createHash("sha256").update(b).digest("hex");
assert.equal(sha(file), "5bd861060bc9b6e195b392b5d400358c588e16884948af171eb443cbd5b9f323");
const table = JSON.parse(file.subarray(16, 16 + file.readUInt32LE(12))).files.webview.files.assets
    .files.async.files;
function chunk(no) {
    const name = Object.keys(table).find((k) => k.startsWith(no + "."));
    const { offset, size } = table[name];
    const pos = 8 + file.readUInt32LE(4) + Number(offset);
    const bytes = file.subarray(pos, pos + size);
    return { name, sha256: sha(bytes), body: bytes.toString() };
}
const refs = {
    448563: [
        "Kktf:",
        "fwnP:",
        "bzoy:",
        "PFzG:",
        "p0Ph:",
        "QeW0:",
        "U9xR:",
        "CG6G:",
        "KW2R:",
        "J3Mi:",
        "lIsV:",
        "jDdw:",
        "bGxe:",
        "zPtK:",
        "O1GF:",
        "VyHF:",
        "Ei33:",
        "Vcrm:",
        "conversation-turn-complete",
        "message_stream_complete",
        "main_stream_complete",
        "async-task-completed",
        "confirmSavedReply(",
        "notifyCompletion(){",
        "completeMessageStream(",
    ],
    599675: ["qoBe(", "workspace-agent-preview-history-v1"],
    218407: ["jc31(", "observedTurn", "attemptId"],
    676334: ["vCWX(", "isStopAction:!", "execution?.isBusy", "stopEnabled:"],
    474534: ["wnpN(", "FC5L("],
    579642: ["Hm7q(", "spaces-chat-status"],
};
const anchors = {};
for (const [no, keys] of Object.entries(refs)) {
    const { name, sha256, body } = chunk(no);
    anchors[name] = {
        sha256,
        units: "UTF-16",
        positions: Object.fromEntries(
            keys.map((k) => {
                const at = body.indexOf(k);
                assert.ok(at >= 0, k);
                return [k, at];
            }),
        ),
    };
}
const { body } = chunk(676334);
const pos = body.lastIndexOf("function(", body.indexOf("isStopAction:!"));
const parsed = parseExpressionAt(body, pos, { ecmaVersion: "latest" });
const fn = parsed.expressions[0].callee;
assert.equal(fn.type, "FunctionExpression");
const text = body.slice(pos, fn.end);
assert.ok(
    text.length < 1300 && text.includes("isResponseStreaming") && text.includes("isStopAction"),
);
const control = runInNewContext(
    "(" + text + ")",
    {},
    { timeout: 250, contextCodeGeneration: { strings: false, wasm: false } },
);
const examples = {};
for (const [name, input, view] of [
    ["idle", {}, {}],
    ["active", { isStreaming: true }, {}],
    ["steering", { isStreaming: true, isSteeringEnabled: true }, {}],
    ["queued", { isStreaming: true, canQueueNativeAnswerSubmission: true }, {}],
    ["upload", { isStreaming: true, isWaitingForFileUploads: true }, {}],
    ["pending", { canStopWhileSubmitting: true }, { isSubmitting: true }],
    ["readOnly", {}, { sendDisabled: true }],
    ["noText", { isStreaming: true, isSteeringEnabled: true }, { hasContent: false }],
    ["editing", { isStreaming: true }, { edit: "ready" }],
]) {
    const x = control(
        { hideInput: false, isStreaming: false, ...input },
        {
            isSubmitting: false,
            hasContent: true,
            hasVoice: false,
            recording: false,
            sendDisabled: false,
            continuationPending: false,
            ...view,
        },
    );
    examples[name] = {
        send: !!x.canSubmit,
        stop: !!x.isStopAction,
        streaming: !!x.isResponseStreaming,
    };
}
console.log(
    JSON.stringify(
        { asar: sha(file), anchors, composer: { pos, sha256: sha(text), examples } },
        null,
        2,
    ),
);
