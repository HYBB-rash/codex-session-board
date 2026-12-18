function remount(mark) {
    mark("sidebar-hidden", {
        oldHostConnected: false,
        removed: true,
        detached: true,
        released: true,
        tasks: 0,
        retained: false,
        visible: false,
        parked: false,
    });
    mark("sidebar-restored", {
        oldHostConnected: false,
        newHost: true,
        sameScroll: false,
        oldScrollConnected: false,
        sameView: true,
        tasks: 1,
        styles: 1,
        active: true,
    });
}

const choices = ["ChatGPT Work", "Codex", "Enhancer"];
const pointer = ["pointerdown", "trigger"];

function input(mark, phase, native, labels, choice, keys) {
    mark(phase, {
        native,
        labels,
        focused: true,
        label: `Switch mode, current mode: ${choice}`,
        actions: keys.map(([action, target]) => ({ action, target, owned: true, trusted: true })),
    });
}

function selection(mark, native, phase, choice, keyboard) {
    const keys = [
        ["Enter", "trigger"],
        ["Home", choices[0]],
        ["ArrowDown", choices[0]],
        ["ArrowUp", "Codex"],
    ];
    if (choice === "Enhancer") keys.push(["End", choices[0]]);
    if (choice === "Codex") keys.push(["ArrowDown", choices[0]]);
    keys.push(["Enter", choice]);
    input(mark, phase, native, choices, choice, keyboard ? keys : [pointer, ["click", choice]]);
}

function cycles(visits, lines, mark, observed) {
    let mode = "work";
    const selected = new Set();
    for (const visit of visits) {
        const { choice, keyboard } = visit;
        if (choice !== "Enhancer") mode = choice === "Codex" ? "codex" : "work";
        selection(mark, mode, "mode-selection", choice, keyboard);
        if (!selected.has(choice)) selection(mark, mode, "mode-reselect", choice, !keyboard);
        selected.add(choice);
        if (visit.remounted) remount(mark);
        if (visit.drawer) {
            const surface = {
                platform: "linux",
                bridge: true,
                installed: true,
                commands: true,
                mounted: true,
                visible: "visible",
            };
            mark("before-drawer", { ...surface, expanded: "false", drawer: false });
            mark("after-drawer", {
                ...surface,
                expanded: "true",
                drawer: true,
                events: [{ type: "click", id: "board-expand", trusted: true, at: lines.length }],
            });
        }
        mark("native-turn", { ...observed });
        mark("intact", visit);
    }
}

function turnEvents(continuity, lines, mark, clean) {
    const { before, visits, after } = continuity;
    const client = "162671e2-ee5a-49e0-90b3-4930e5dcdbf5";
    const observed = {
        ...before,
        hostId: "local",
        client,
        connected: "ready",
        watching: true,
        stopped: false,
    };
    mark("turn-client", { hostId: "local", client });
    mark("held-request", { threadId: before.threadId, turnId: before.turnId });
    mark("turn", before);
    mark("native-turn", { ...observed });
    for (let i = 0; i < 3; i++) {
        const visible = i !== 1;
        mark("shortcut", { expected: visible, visible });
        mark("shortcut-ownership", { before: 4 + i * 2, after: 5 + i * 2 });
    }
    cycles(visits, lines, mark, observed);
    clean("release", "complete");
    mark("native-turn", { ...observed, ...after });
    mark("native-receipts", [
        `response_routed conversationId=${before.threadId} method=turn/start `,
    ]);
}

export function receiptLog(result, rpm, rpc) {
    const lines = [];
    function mark(phase, value) {
        lines.push({ phase, value, time: lines.length });
    }
    function clean(...names) {
        for (const name of names) mark("cleanup", { name, success: true });
    }
    mark("runtime-rpm", rpm);
    mark("verified-listener", { attempts: 1 });
    mark("official-host", {
        binary: "/usr/lib/chatgpt/ChatGPT",
        pid: 42,
        port: 35000,
        inode: "42",
        created: "2",
        device: "9",
        portFile: "a".repeat(64),
    });
    mark("rpc-cache", rpc);
    clean("releaseObject");
    for (let i = 0; i < (result.continuity ? 1 : 2); i++) {
        const { mode, rows } = result.state;
        input(mark, "mode-dismiss", mode, rows, choices[0], [pointer, ["Escape", "menu"]]);
    }
    if (result.continuity) turnEvents(result.continuity, lines, mark, clean);
    clean("releaseObject", "abort", "drained", "remove", "stop", "releaseObject");
    mark("lifecycle", result.lifecycle);
    clean("document", "client", "close", "disconnect", "stopModel");
    mark("result", result);
    return lines;
}
