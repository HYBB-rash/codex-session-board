import assert from "node:assert/strict";
import { verifyRpcCache } from "./rpc-contract.mjs";

function processIdentity(values) {
    const [listener] = values("verified-listener", 1);
    assert(Number.isInteger(listener.attempts) && listener.attempts >= 1 && listener.attempts <= 6);
    const [host] = values("official-host", 1);
    assert.equal(host.binary, "/usr/lib/chatgpt/ChatGPT");
    assert(Number.isInteger(host.pid) && host.pid > 1);
    assert(Number.isInteger(host.port) && host.port > 0 && host.port <= 65535);
    for (const field of ["created", "inode", "device"]) assert.match(host[field], /^[1-9]\d*$/);
    assert.match(host.portFile, /^[\da-f]{64}$/);
}

function verifiedDocument(values, events) {
    const [row] = values("committed-document", 1);
    const { target, frame, loader, context, ready, waits, ...surface } = row;
    for (const id of [target, frame, loader, context]) assert(typeof id === "string" && id);
    assert(["interactive", "complete"].includes(ready));
    assert(Array.isArray(waits) && waits.length < 450);
    for (const reason of waits)
        assert(["initial-blank", "initial-world", "loading"].includes(reason));
    const path = "app://-/index.html";
    assert.deepEqual(surface, { top: true, origin: "app://-", path, document: path, bridge: true });
    const position = (name) => events.findIndex((e) => e.phase === name);
    const index = position("committed-document");
    assert(index > position("official-host") && index < position("rpc-cache"));
    if (position("language-fixture") !== -1) assert(index < position("language-fixture"));
}

const drawerPhases = ["before-drawer", "after-drawer", "closed-drawer"];

function closedDrawer({ focused, events }, start, finish) {
    assert.equal(focused, true, "drawer handle lost focus");
    const observed = events.filter(
        ({ at }) => Number.isSafeInteger(at) && at >= start && at <= finish,
    );
    const inputs = observed.filter(
        ({ type, id, key }) =>
            (id === "board-collapse" && type === "click") ||
            (type === "keydown" && key === "Escape"),
    );
    assert.equal(inputs.length, 1, "missing or duplicate drawer dismissal");
    const [close] = inputs;
    assert.equal(close.trusted, true);
    const restored = observed
        .slice(observed.indexOf(close) + 1)
        .some(
            ({ type, id, trusted, at }) =>
                id === "board-expand" && type === "focusin" && trusted === true && at >= close.at,
        );
    assert(restored, "missing focus transfer after drawer dismissal");
    return close.type;
}

function drawerEvents(events) {
    const drawers = events.filter(({ phase }) => drawerPhases.includes(phase));
    assert.equal(drawers.length, 12);
    const dismissals = [];
    let last = 0;
    for (const [index, { phase, time, value }] of drawers.entries()) {
        assert.equal(phase, drawerPhases[index % 3]);
        const open = phase === "after-drawer";
        assert(Number.isSafeInteger(time) && time >= last);
        assert.equal(value.platform, "linux");
        assert.equal(value.visible, "visible");
        for (const name of ["bridge", "installed", "mounted", "commands"])
            assert.equal(value[name], true, name);
        assert.equal(value.drawer, open);
        assert.equal(value.expanded, String(open));
        if (open) {
            const clicks = value.events.filter(
                ({ id, type, at }) =>
                    id === "board-expand" && type === "click" && at >= last && at <= time,
            );
            assert.equal(clicks.length, 1, "missing or duplicate drawer click");
            assert.equal(clicks[0].trusted, true);
        }
        if (phase === "closed-drawer") dismissals.push(closedDrawer(value, last, time));
        last = time;
    }
    assert.deepEqual(dismissals, ["keydown", "click", "keydown", "keydown"]);
}

function sidebarLifecycle(events, visits) {
    const phases = ["sidebar-hidden", "sidebar-restored", ...drawerPhases, "intact"];
    const actual = events.filter((e) => phases.includes(e.phase));
    const expected = visits.flatMap((visit) => [
        ...(visit.remounted ? phases.slice(0, 2) : []),
        ...(visit.drawer ? drawerPhases : []),
        "intact",
    ]);
    assert.deepEqual(
        actual.map((event) => event.phase),
        expected,
        "missing sidebar transfer",
    );
    const transitions = actual.filter((e) => e.phase.startsWith("sidebar-"));
    const retained = transitions[0].value.retained;
    assert.equal(typeof retained, "boolean");
    for (const { phase, value } of transitions) {
        if (phase === "sidebar-hidden")
            assert.deepEqual(value, {
                oldHostConnected: false,
                removed: true,
                detached: true,
                released: true,
                tasks: 0,
                retained,
                visible: false,
                parked: retained,
            });
        else
            assert.deepEqual(value, {
                oldHostConnected: false,
                newHost: true,
                sameScroll: retained,
                oldScrollConnected: retained,
                sameView: true,
                tasks: 1,
                styles: 1,
                active: true,
            });
    }
}

function rendererTurns(events, values, { before, after, visits }) {
    const [connection] = values("turn-client", 1);
    const { client } = connection;
    assert.match(client, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.deepEqual(connection, { hostId: "local", client });
    const sample = { ...connection, connected: "ready", watching: true, stopped: false };
    const { threadId, turnId } = before;
    const held = events.filter((e) => e.phase === "held-request" && e.value.threadId === threadId);
    assert.deepEqual(
        held.map((e) => e.value),
        [{ threadId, turnId }],
        "wrong or missing held request",
    );
    assert(events.indexOf(held[0]) > events.findIndex((e) => e.phase === "turn-client"));
    assert(events.indexOf(held[0]) < events.findIndex((e) => e.phase === "turn"));
    const expected = ["turn-client", "turn", "native-turn"];
    for (const _ of visits) expected.push("native-turn", "intact");
    expected.push("native-turn", "native-receipts");
    assert.deepEqual(
        events.filter((e) => expected.includes(e.phase)).map((e) => e.phase),
        expected,
    );
    assert.deepEqual(values("native-turn", visits.length + 2), [
        ...Array(visits.length + 1).fill({ ...sample, ...before }),
        { ...sample, ...after },
    ]);
}

function route({ actions, labels, focused }, choice, keyboard) {
    const index = labels.indexOf(choice);
    assert(index !== -1);
    for (const event of actions) assert(event.owned === true && event.trusted === true);
    const actual = actions.map(({ action, target }) => [action, target]);
    if (!keyboard) {
        assert.deepEqual(actual, [
            ["pointerdown", "trigger"],
            ["click", choice],
        ]);
        return;
    }
    assert.equal(focused, true);
    assert(actual.length >= 5, "missing required keyboard inputs");
    const home = actual[1][1];
    assert(labels.includes(home) || home === "menu");
    const expected = [
        ["Enter", "trigger"],
        ["Home", home],
        ["ArrowDown", labels[0]],
        ["ArrowUp", labels[1]],
    ];
    if (index === labels.length - 1)
        expected.push(["End", labels[0]], ["ArrowDown", choice], ["ArrowUp", labels[0]]);
    else for (const label of labels.slice(0, index)) expected.push(["ArrowDown", label]);
    assert.deepEqual(actual, [...expected, ["Enter", choice]]);
}

function verifyLocale(values, result, spec) {
    assert.equal(result.locale, spec.locale);
    assert.equal(result.localeFixture, spec.localeFixture);
    const { locale = "en-US", localeFixture } = spec;
    assert(["en-US", "zh-CN"].includes(locale));
    const work = locale === "zh-CN" ? "ChatGPT 工作" : "ChatGPT Work";
    assert.deepEqual(values("native-locale", 1), [
        { browser: locale, document: locale, title: work },
    ]);
    if (localeFixture === undefined) values("language-fixture", 0);
    else {
        assert.equal(localeFixture, "offline-native-catalog");
        assert.equal(locale, "zh-CN");
        assert.equal(result.status, "pass", "a language fixture cannot trigger product repair");
        assert.deepEqual(values("language-fixture", 1), [
            {
                before: "NoValues",
                source: "Bootstrap:Recognized",
                enabled: true,
                success: true,
                sameUser: true,
            },
        ]);
    }
    return (name) => (name === "ChatGPT Work" ? work : name);
}

function modeCaption(label, choice, requirePurpose) {
    const pattern = label.split(choice);
    const description = pattern.join("").trim();
    assert(pattern.length === 2 && description);
    if (requirePurpose)
        assert(
            /\bmode\b|模式|^(?:current|当前)[:：]$/iu.test(description),
            "inconclusive native mode trigger; no automatic repair",
        );
    return pattern;
}

function menuEvents(events, { state, continuity }, translate) {
    const sequence = events.filter(
        (e) => e.phase.startsWith("mode-") || ["turn", "intact", "native-turn"].includes(e.phase),
    );
    let pattern;
    function take(phase, choice, mode) {
        const event = sequence.shift();
        assert.equal(event?.phase, phase, "missing or misplaced menu input");
        const proof = event.value;
        assert.deepEqual(proof.labels.toSorted(), state.rows.map(translate).toSorted());
        assert.equal(proof.native, mode);
        assert.deepEqual(
            proof.labels.filter((name) => proof.label.includes(name)),
            [translate(choice)],
        );
        pattern ??= modeCaption(proof.label, translate(choice), !continuity);
        assert.equal(proof.label, pattern.join(translate(choice)));
        return proof;
    }
    const initial = continuity ? "Enhancer" : "ChatGPT Work";
    for (let i = 0; i < (continuity ? 1 : 2); i++) {
        const { focused, actions } = take("mode-dismiss", initial, state.mode);
        assert.equal(focused, true);
        assert.deepEqual(actions, [
            { action: "pointerdown", target: "trigger", trusted: true, owned: true },
            { action: "Escape", target: "menu", trusted: true, owned: true },
        ]);
    }
    let mode = state.mode;
    const selected = new Set();
    if (continuity) {
        assert.equal(sequence.shift()?.phase, "turn");
        assert.equal(sequence.shift()?.phase, "native-turn");
    }
    for (const { choice, keyboard } of continuity?.visits ?? []) {
        if (choice !== "Enhancer") mode = choice === "Codex" ? "codex" : "work";
        route(take("mode-selection", choice, mode), translate(choice), keyboard);
        if (!selected.has(choice))
            route(take("mode-reselect", choice, mode), translate(choice), !keyboard);
        selected.add(choice);
        assert.equal(sequence.shift()?.phase, "native-turn");
        assert.equal(sequence.shift()?.phase, "intact");
    }
    if (continuity) assert.equal(sequence.shift()?.phase, "native-turn");
    assert.equal(sequence.length, 0);
}

function nativeReceipts(values, { before, visits, searchShortcut, shortcutOwnership }) {
    assert.deepEqual(values("turn", 1), [before]);
    assert.deepEqual(values("intact", 12), visits);
    assert.deepEqual(
        values("shortcut", 3),
        searchShortcut.map((visible) => ({ visible, expected: visible })),
    );
    assert.deepEqual(
        values("shortcut-ownership", 3),
        shortcutOwnership.map(([before, after]) => ({ before, after })),
    );
    const [responses] = values("native-receipts", 1);
    assert.equal(responses.length, 1);
    const [line] = responses;
    assert(line.includes("response_routed") && line.includes(`conversationId=${before.threadId} `));
    assert(line.includes("method=turn/start ") && !line.includes("method=turn/interrupt"));
}

function verifyCleanup(values, completed) {
    const cleanup = [
        "releaseObject",
        ...(completed ? ["release", "complete"] : []),
        "releaseObject",
        "abort",
        "drained",
        "remove",
        "stop",
        "releaseObject",
        "document",
        "client",
        "close",
        "disconnect",
        "stopModel",
    ];
    assert.deepEqual(
        values("cleanup", cleanup.length),
        cleanup.map((name) => ({ name, success: true })),
    );
}

export function verifyWindowReceipts(stdout, result, spec) {
    const { rpm, rpc } = spec;
    const events = stdout
        .split("\n")
        .filter((x) => x.startsWith('{"phase":"'))
        .map((x) => JSON.parse(x));
    const values = (key, count) => {
        const matches = events.filter((x) => x.phase === key);
        assert.equal(matches.length, count, `expected ${count} ${key} receipt(s)`);
        return matches.map((x) => x.value);
    };
    assert.equal(rpm.name, `chatgpt-${result.version}-1.x86_64`);
    assert.match(rpm.headerSha256, /^[0-9a-f]{64}$/);
    assert.match(rpm.payloadSha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(values("runtime-rpm", 1), [rpm]);
    verifyRpcCache(rpc, values("rpc-cache", 1)[0]);
    processIdentity(values);
    verifiedDocument(values, events);
    menuEvents(events, result, verifyLocale(values, result, spec));
    if (result.continuity) {
        rendererTurns(events, values, result.continuity);
        nativeReceipts(values, result.continuity);
        sidebarLifecycle(events, result.continuity.visits);
        drawerEvents(events);
    } else {
        values("turn-client", 0);
        values("held-request", 0);
        values("native-turn", 0);
        values("sidebar-hidden", 0);
        values("sidebar-restored", 0);
        for (const phase of ["turn", "intact", "shortcut", ...drawerPhases, "native-receipts"])
            values(phase, 0);
    }
    verifyCleanup(values, !!result.continuity);
    assert.deepEqual(values("lifecycle", 1), [result.lifecycle]);
    assert.equal(events.at(-1)?.phase, "result");
}
