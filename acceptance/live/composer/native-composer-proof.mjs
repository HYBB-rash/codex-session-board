import assert from "node:assert/strict";

function starts(desktopLog, method) {
    return desktopLog
        .split("\n")
        .filter(
            (line) =>
                line.startsWith("[AppServerConnection] response_routed") &&
                line.split(/\s+/).includes(`method=${method}`),
        );
}

export function assertUnsent(requests, desktopLog) {
    assert.equal(requests.length, 0);
    assert.equal(starts(desktopLog, "thread/start").length, 0);
    assert.equal(starts(desktopLog, "turn/start").length, 0);
}

export function assertFirstTurn({ marker, threadId, thread, history, requests, desktopLog }) {
    assert.match(threadId, /^[a-f0-9-]{36}$/);
    assert.equal(thread.id, threadId);
    assert.equal(history.nextCursor, null);
    assert.equal(history.data.length, 1);
    const [turn] = history.data;
    assert.ok(turn.id);
    assert.equal(turn.status, "completed");
    const users = turn.items.filter((item) => item.type === "userMessage");
    assert.equal(users.length, 1);
    assert.ok(users[0].content.some((item) => item.type === "text" && item.text.includes(marker)));
    assert.ok(
        turn.items.some((item) => item.type === "agentMessage" && item.text === "isolated echo"),
    );
    const sent = requests.filter((request) => JSON.stringify(request.input).includes(marker));
    assert.equal(sent.length, 1);
    for (const method of ["thread/start", "turn/start"]) {
        const rows = starts(desktopLog, method);
        assert.equal(rows.length, 1, `${method} count`);
        const fields = rows[0].split(/\s+/);
        assert.ok(fields.includes("errorCode=null"), `${method} rejected`);
        if (method === "turn/start") assert.ok(fields.includes(`conversationId=${threadId}`));
    }
    return {
        threadId,
        turnId: turn.id,
        cwd: thread.cwd,
        projectId: thread.projectId,
        model: sent[0].model,
    };
}
