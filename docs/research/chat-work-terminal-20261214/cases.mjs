// Independent test controller. Labels are never passed to the detectors.
export const id = (k) => `01000000-0000-4000-8000-${String(k).padStart(12, "0")}`;
const [session, u, m, r, attempt, other] = [1, 2, 3, 4, 5, 6].map(id);
export const heldQuestion = {
    codex_request_user_input: {
        request_id: "q",
        status: "pending",
        question_ids: ["a"],
        is_blocking: true,
    },
    content_references: [
        {
            type: "client_defined_widget",
            category: "ask_user_input_v2",
            start_idx: 0,
            end_idx: 1,
            matched_text: "q",
            data: { questions: [{ question: "a", type: "free_text", free_text_placeholder: "a" }] },
        },
    ],
};
const approval = {
    jit_plugin_data: {
        from_server: {
            type: "confirm_action",
            body: {
                actions: [
                    { type: "allow", allow: { target_message_id: other } },
                    { type: "deny", deny: { target_message_id: other } },
                ],
                operation: "fixture",
            },
        },
    },
};
const role = (key, author, at) => ({
    id: key,
    author: { role: author },
    content: { content_type: "text", parts: ["test"] },
    status: "finished_successfully",
    recipient: "all",
    create_time: at,
    metadata: { working_turn_id: id(7), turn_exchange_id: id(8) },
});
export const user = role(u, "user", 10);
const hold = (name, patch) => ({ name, truth: "open", patch });
const done = (name, patch) => ({ name, truth: "settled", patch });
export const scenarios = [
    done("normal", {}),
    done("long-stream", { priorTools: 1 }),
    done("multi-tool", { priorTools: 2 }),
    done("left-page", { page: false, cache: "stale" }),
    done("detail-evicted", { page: false, cache: "absent" }),
    done("missed-wake", { page: false, cache: "absent", wake: "timer" }),
    done("reconnected-with-bound-result", {
        restart: true,
        receipt: "bound",
        page: false,
        cache: "absent",
    }),
    done("after-start-summary", {
        restart: true,
        history: false,
        page: false,
        cache: "absent",
        receipt: "absent",
    }),
    done("history-only", { restart: true, cache: "exact", receipt: "absent" }),
    done("restart-old-stream", { restart: true, page: false, cache: "stale" }),
    done("completed-without-marker", { marker: false }),
    done("exact-result-only", { receipt: "bound", restart: true, marker: false, close: null }),
    hold("final-during-stream", { streaming: true, close: null, marker: false, lt: r }),
    hold("main-only", { streaming: true, close: null, marker: false, lt: r, end: false }),
    hold("message-only", { lt: r, close: null }),
    hold("bound-still-open", { lt: r }),
    hold("stage-running", { streaming: true }),
    hold("tool-tail", { tail: "tool" }),
    hold("intermediate", { channel: "analysis" }),
    hold("questions", { meta: heldQuestion }),
    hold("async-form", {
        meta: {
            codex_request_user_input_async: { item_id: "item", questions: [{ title: "wait" }] },
        },
    }),
    hold("approval", { tail: "approval" }),
    hold("handoff", { meta: { trigger_async_ux: true } }),
    hold("background", { async: 7 }),
    hold("async-owner", { async: 3 }),
    hold("cancel", { result: "cancelled", close: "interrupted" }),
    hold("failed", { result: "failed", close: "failed" }),
    hold("interrupted", { meta: { finish_details: { type: "interrupted" } } }),
    hold("incomplete", { meta: { is_complete: false } }),
    hold("provisional", { meta: { clientOnlyMessage: true } }),
    hold("optimistic", { optimistic: true }),
    hold("previous-stream", { closeId: other, resultId: other }),
    hold("previous-attempt", { attempt: other }),
    hold("stale-epoch", { epoch: 2 }),
    hold("prior-input", { prompt: other }),
    hold("changed-head", { reread: other }),
    hold("regenerated-old-leaf", { excluded: [m] }),
    hold("next-input", { tail: "user" }),
    hold("unexpected-result", { result: "failed" }),
    hold("error-after-marker", { close: "failed" }),
    hold("sibling-response", { fork: true }),
    hold("non-final", { end: false }),
    // Adversarial worlds with exactly the same exposed facts as normal and exact-result-only.
    hold("opaque-handoff", {}),
    hold("opaque-after-recovery", { receipt: "bound", restart: true, marker: false, close: null }),
];
export function frame(source, patch = {}, timed = false) {
    const x = {
        page: true,
        cache: "stale",
        history: true,
        receipt: "live",
        attempt,
        epoch: 1,
        prompt: u,
        streaming: false,
        marker: true,
        lt: null,
        close: "completed",
        result: "completed",
        closeId: r,
        resultId: r,
        async: null,
        reread: m,
        excluded: [],
        ...patch,
    };
    const reply = {
        ...role(m, "assistant", 15),
        channel: x.channel ?? "final",
        end_turn: x.end ?? true,
        update_time: timed ? 21 : null,
    };
    Object.assign(
        reply.metadata,
        source === "chat" ? { is_complete: true, finish_details: { type: "stop" } } : {},
        x.meta,
    );
    const path = [
        user,
        ...Array.from({ length: x.priorTools ?? 0 }, (_, i) => role(id(i + 40), "tool", 11 + i)),
        reply,
    ];
    if (x.tail) {
        const tail = role(other, x.tail === "user" ? "user" : "tool", 22);
        if (x.tail === "approval")
            Object.assign(tail, {
                metadata: approval,
                channel: "commentary",
                recipient: "assistant",
            });
        path.push(tail);
    }
    const mapping = Object.fromEntries(
        path.map((message, j) => [
            message.id,
            {
                id: message.id,
                message,
                parent: path[j - 1]?.id ?? null,
                children: path[j + 1] ? [path[j + 1].id] : [],
            },
        ]),
    );
    if (x.fork) {
        mapping[u].children.push(other);
        mapping[other] = {
            id: other,
            parent: u,
            children: [],
            message: { ...reply, id: other, status: "in_progress", end_turn: false },
        };
    }
    const result =
        x.receipt === "absent"
            ? null
            : {
                  requestId: x.resultId,
                  result: x.result,
                  ...(x.receipt === "bound" && { terminalMessageId: m }),
              };
    return {
        session,
        source,
        origin: source === "chat" ? null : "tpp",
        mapping: x.history ? mapping : null,
        node: x.history ? path.at(-1).id : null,
        epoch: x.epoch,
        attempt: x.attempt,
        turn: u,
        optimistic: !!x.optimistic,
        async: x.async,
        LT: x.lt,
        raw: x.streaming ? "streaming" : "idle",
        MS: x.marker && result ? r : null,
        i4: result,
        rG: x.close && result ? { streamRequestId: x.closeId, status: x.close } : null,
        start: x.restart
            ? null
            : { session, source, epoch: 1, attempt, turn: x.prompt, LT: r, excluded: x.excluded },
        secondHead: x.reread === m ? path.at(-1).id : x.reread,
        page: x.page,
        cache: x.cache,
        wake: x.wake ?? "event",
    };
}
export const matrix = scenarios.flatMap(({ name, truth, patch }) =>
    ["chat", "work"].flatMap((source) =>
        [true, false].map((timed) => ({ name, truth, timed, input: frame(source, patch, timed) })),
    ),
);
