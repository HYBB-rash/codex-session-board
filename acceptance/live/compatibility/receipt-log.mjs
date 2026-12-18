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

function cycles(visits, lines, mark) {
    for (const visit of visits) {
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
        mark("intact", visit);
    }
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
    if (result.continuity) {
        const { before, visits } = result.continuity;
        mark("turn", before);
        for (let i = 0; i < 3; i++) {
            const visible = i !== 1;
            mark("shortcut", { expected: visible, visible });
            mark("shortcut-ownership", { before: 4 + i * 2, after: 5 + i * 2 });
        }
        cycles(visits, lines, mark);
        clean("release", "complete");
        mark("native-receipts", [
            `response_routed conversationId=${before.threadId} method=turn/start `,
        ]);
    }
    clean("releaseObject", "abort", "drained", "remove", "stop", "releaseObject");
    mark("lifecycle", result.lifecycle);
    clean("document", "client", "close", "disconnect", "stopModel");
    mark("result", result);
    return lines;
}
