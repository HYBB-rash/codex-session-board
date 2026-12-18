import assert from "node:assert/strict";

const change = (phase, update) => [phase, (value) => Object.assign(value, update)];

const identity = {
    entitlement: change("runtime-rpm", { headerSha256: "" }),
    mainWorld: change("committed-document", { context: "" }),
    mainDocument: change("committed-document", { top: false }),
    listener: change("verified-listener", { attempts: 0 }),
    locale: change("native-locale", { document: "" }),
    owner: ["mode-dismiss", (v) => Object.assign(v.actions[0], { owned: false })],
    escape: change("mode-dismiss", { focused: false }),
    cleanup: change("cleanup", { success: false }),
    nonce: change("result", { nonce: "" }),
    bindings: ["result", (v) => Object.assign(v.factories[0], { source: "" })],
};
const interaction = {
    ...identity,
    trustedInput: ["mode-selection", (v) => Object.assign(v.actions[0], { trusted: false })],
    reselect: change("mode-reselect", { actions: [] }),
    keyboardCodex: [
        "mode-selection",
        (v) => v.actions.pop(),
        (v) => v.actions.at(-1)?.action === "Enter" && v.actions.at(-1).target === "Codex",
    ],
    lostFocus: change("closed-drawer", { focused: false }),
    missingDetach: change("sidebar-hidden", { detached: false }),
    staleMount: change("sidebar-restored", { newHost: false }),
    shortcut: ["shortcut", (v) => Object.assign(v, { visible: !v.visible })],
    conversation: change("native-turn", { threadId: "" }),
    interruption: ["native-receipts", (v) => v.push("method=turn/interrupt ")],
    draft: ["result", (v) => Object.assign(v.continuity, { draft: false })],
};

function exercise(lines, check, [phase, change, pick]) {
    const copy = lines.slice();
    const index = copy.findIndex((line) => {
        if (!line.startsWith(`{"phase":"${phase}"`)) return false;
        return !pick || pick(JSON.parse(line).value);
    });
    assert.notEqual(index, -1, "missing control input");
    const row = JSON.parse(copy[index]);
    change(row.value);
    copy[index] = JSON.stringify(row);
    assert.notEqual(lines[index], copy[index], "ineffective negative control");
    assert.throws(() => check(copy.join("\n")), { code: "ERR_ASSERTION" });
}

export function negativeControls(stdout, full, check) {
    const cases = full ? interaction : identity;
    const lines = stdout.split("\n");
    for (const [name, control] of Object.entries(cases)) {
        try {
            exercise(lines, check, control);
        } catch (cause) {
            throw Object.assign(Error(`acceptance self-check failed: ${name}`, { cause }), {
                code: "ERR_ACCEPTANCE_SELF_CHECK",
            });
        }
    }
    return Object.keys(cases);
}
