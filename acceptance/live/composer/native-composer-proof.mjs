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

export function assertUnsent(requests, desktopLog, draft) {
    assert.equal(requests.length, 0);
    const prepared = starts(desktopLog, "thread/start");
    assert.ok(
        prepared.length === 0 ||
            (draft && prepared.length === 1 && prepared[0].includes("errorCode=null")),
    );
    assert.equal(starts(desktopLog, "turn/start").length, 0);
}

export function assertFirstTurn({
    marker,
    threadId,
    thread,
    history,
    requests,
    desktopLog,
    draft,
    attachments,
}) {
    assert.match(threadId, /^[a-f0-9-]{36}$/);
    assert.equal(thread.id, threadId);
    assert.notEqual(draft, threadId);
    assert.equal(history.nextCursor, null);
    assert.equal(history.data.length, 1);
    const [turn] = history.data;
    assert.ok(turn.id);
    assert.equal(turn.status, "completed");
    const users = turn.items.filter((item) => item.type === "userMessage");
    assert.equal(users.length, 1);
    assert.ok(users[0].clientId);
    const prompt = users[0].content.find(
        (item) => item.type === "text" && item.text.includes(marker),
    )?.text;
    assert.ok(prompt);
    assert.ok(
        turn.items.some((item) => item.type === "agentMessage" && item.text === "isolated echo"),
    );
    const sent = requests.filter(({ input }) =>
        input.some(
            ({ role, content }) =>
                role === "user" &&
                content?.some(
                    ({ type, text }) => type === "input_text" && text.trim() === prompt.trim(),
                ),
        ),
    );
    assert.equal(sent.length, 1);
    if (attachments) assertAttachments(attachments, sent[0], prompt, users[0]);
    verifyStarts(desktopLog, draft, threadId);
    return {
        threadId,
        draft,
        turnId: turn.id,
        messageId: users[0].clientId,
        cwd: thread.cwd,
        projectId: thread.projectId,
        model: sent[0].model,
    };
}

function assertAttachments(attachments, request, prompt, user) {
    assert.equal(request.model, "gpt-6.1-sol");
    assert.equal(request.reasoning.effort, "medium");
    assert.ok(prompt.includes(attachments.file));
    const images = user.content.filter(({ type }) => type === "localImage");
    assert.equal(images.length, 1);
    assert.ok(prompt.includes(images[0].path));
    const modelImages = request.input.flatMap(
        ({ content }) => content?.filter(({ type }) => type === "input_image") ?? [],
    );
    assert.equal(modelImages.length, 1);
    assert.equal(modelImages[0].image_url, `data:image/png;base64,${attachments.png}`);
}

function verifyStarts(desktopLog, draft, threadId) {
    for (const method of ["thread/start", "turn/start"]) {
        const rows = starts(desktopLog, method);
        assert.equal(rows.length, method === "thread/start" && draft ? 2 : 1, `${method} count`);
        assert.ok(
            rows.every((row) => row.split(/\s+/).includes("errorCode=null")),
            `${method} rejected`,
        );
        const fields = rows[0].split(/\s+/);

        if (method === "turn/start") assert.ok(fields.includes(`conversationId=${threadId}`));
    }
}
