import { matrix } from "./cases.mjs";
import assert from "node:assert/strict";
import { readFileSync, readlinkSync } from "node:fs";
import { pathToFileURL } from "node:url";
const home = process.env.HOME,
    pid = +process.env.APP_PID;
assert.match(home, /^\/tmp\/tmp\.[A-Za-z0-9]+$/);
assert.ok(pid > 1 && readFileSync("/proc/1/cmdline", "utf8").includes("xvfb-run"));
assert.equal(readlinkSync(`/proc/${pid}/exe`), "/usr/lib/chatgpt/ChatGPT");
const { linuxOwnsPort } = await import(
    pathToFileURL(process.cwd() + "/dist/installer/official/linux-process.js")
);
assert.ok(linuxOwnsPort(Number(process.env.APP_CDP_PORT), pid));
assert.equal(
    Number(readFileSync(home + "/profile/DevToolsActivePort", "utf8").split("\n")[0]),
    Number(process.env.APP_CDP_PORT),
);
const { connect, targets, until, model } = await import(
    pathToFileURL(process.cwd() + "/acceptance/live/composer/native-composer-cdp.mjs")
);
async function experiment(inputs) {
    const entry = document.querySelector('script[type=module][src*="/assets/348410."]');
    const l = (await import(entry.src)).__webpack_require__;
    const s = l("iDH4").lv().scope,
        a = l("Kktf"),
        p = l("p0Ph"),
        g = l("PFzG"),
        classify = l("CG6G").X,
        ask = l("J3Mi"),
        parse = l("jDdw").O8;
    const data = { network: "loopback-only", lazy: !!l.m.qoBe, trace: [] };
    if (!data.lazy) await l.e(599675);
    const preview = l("qoBe").rs;
    const follow = l("U9xR");
    const uuid = () => crypto.randomUUID();
    for (const source of ["chat", "work"]) {
        const id = uuid(),
            u = uuid(),
            f = uuid(),
            rid = uuid(),
            exchange = uuid(),
            attempt = uuid();
        const put = (atom, v) => s.set(atom, id, v),
            get = (k) => s.get(k, id);
        const make = (key, role, more = {}) => ({
            id: key,
            author: { role },
            content: { content_type: "text", parts: ["offline"] },
            metadata: { working_turn_id: exchange, turn_exchange_id: exchange },
            recipient: "all",
            status: "finished_successfully",
            ...more,
        });
        const user = make(u, "user", { create_time: 10 });
        const reply = make(f, "assistant", {
            channel: "final",
            end_turn: true,
            create_time: 15,
            update_time: null,
        });
        const messages = (...xs) => {
            const path = [user, ...xs];
            const tree = Object.fromEntries(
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
            put(p.wb, tree);
            put(p.Zv, path.at(-1).id);
        };
        const capture = [];
        const tour = uuid(),
            first = uuid(),
            last = uuid(),
            stream = uuid(),
            round = [];
        const observe = (k) => {
            const z = (atom) => s.get(atom, tour),
                ack = z(p.Dm)?.[first];
            round.push({
                k,
                F1: z(a.F1),
                H: z(a.H),
                Od: z(a.Od) === first ? "user" : z(a.Od) === last ? "reply" : "other",
                ack: ack?.isOptimistic === false,
                optimistic: ack?.isOptimistic === true,
                omittedZero: ack?.omittedErrorChildCount === 0,
                canonical: z(a.jS) === tour,
                attempt: z(g.R1) != null,
                LT: z(a.LT) === stream,
                flow: z(a.fY)?.promptMessageId === first && z(a.fY)?.requestId === first,
                iU: z(a.iU) != null,
                complete: z(a.i4)?.result ?? null,
            });
        };
        const prompt = make(first, "user", { create_time: 10 });
        a.eg({
            scope: s,
            conversationId: tour,
            conversationOrigin: source === "work" ? "tpp" : null,
            recordInSidebar: false,
            userMessage: prompt,
            streamRequestId: null,
        });
        observe("local");
        a.mC(s, {
            conversationId: tour,
            promptMessageId: first,
            requestId: first,
            isTemporaryChat: false,
        });
        a.C9({ scope: s, conversationId: tour, streamRequestId: stream });
        observe("request");
        a.xI({
            scope: s,
            conversationId: tour,
            message: prompt,
            streamAction: "next",
            fallbackParentId: null,
        });
        observe("echo");
        a.xI({
            scope: s,
            conversationId: tour,
            message: { ...reply, id: last, metadata: { ...reply.metadata, parent_id: first } },
            streamAction: "next",
            fallbackParentId: first,
        });
        observe("reply");
        a._E(s, tour, stream);
        observe("marker");
        a.FO(s, tour, { streamRequestId: stream, status: "completed" });
        a.HW({ scope: s, conversationId: tour, markUnread: false });
        observe("settled");
        s.set(p.Q8, tour, false);
        const start = performance.now();
        const read = (k) => {
            const m = get(a.Jv),
                node = get(a.Od),
                xs = get(l("CTBG").g4),
                stream = get(a.LT);
            const candidate = classify(xs, u, new Set());
            const wait = get(ask.T4),
                i = get(a.i4),
                r = get(a.rG),
                x = get(p.MS);
            const claim = follow.Lw(s.get, id);
            const recovered = claim && follow.$j({ current_node: node, mapping: m }, claim);
            data.trace.push({
                source,
                k,
                follow: claim ? recovered === node : null,
                questionWait: get(ask.T4)?.nativeRequestMetadata?.is_blocking === true,
                postSignal: get(l("Ei33").c2),
                at: Math.round((performance.now() - start) * 100) / 100,
                raw: get(p.Ss),
                F1: get(a.F1),
                H: get(a.H),
                xG: get(a.xG),
                LT: stream === rid,
                MS: x === rid,
                attempt: get(g.R1) === attempt,
                async: get(a.r4),
                rG: r?.status ?? null,
                i4: i?.result ?? null,
                terminalMatches: i?.terminalMessageId === node,
                streamMatches: i?.requestId === rid && r?.streamRequestId === rid && x === rid,
                X: candidate?.outcome ?? null,
                excluded: classify(xs, u, new Set([f]))?.outcome ?? null,
                preview: get(preview),
                questions: wait?.kind ?? null,
                blocking: wait?.nativeRequestMetadata?.is_blocking ?? null,
                approval:
                    !!m && l("lIsV").X_(m[node].message)?.item?.type === "chatgpt-tool-approval",
            });
        };
        put(p.Q8, true);
        put(p.f4, source === "chat" ? null : "tpp");
        messages();
        put(g.yI, attempt);
        put(p.AZ, null);
        put(p.Ss, "idle");
        read("before");
        put(p.Ss, "streaming");
        a.C9({ scope: s, conversationId: id, streamRequestId: rid });
        a.mC(s, { conversationId: id, promptMessageId: u, requestId: u, isTemporaryChat: false });
        read("started");
        messages({ ...reply, status: "in_progress", end_turn: false });
        read("delta");
        const step = make(uuid(), "tool", { channel: "analysis", end_turn: true });
        messages(step);
        read("tool1");
        messages(step, { ...step, id: uuid() });
        read("tool2");
        messages(reply);
        read("finalWhileActive");
        data[source] = {
            round,
            main: parse({
                type: "main_stream_complete",
                conversation_id: id,
                turn_exchange_id: exchange,
            })?.type,
            message: parse({ type: "message_stream_complete", conversation_id: id })?.type,
            missing: parse({ type: "message_stream_complete" })?.type ?? null,
            wrong: a._E(s, id, uuid()),
        };
        read("wrongStream");
        const calls = [];
        const confirm = (
            k,
            {
                head = f,
                prompt = u,
                active = true,
                terminal = false,
                handoff = false,
                seen = f,
            } = {},
        ) => {
            const count = calls.length;
            l("O1GF").Y.prototype.confirmSavedReply.call(
                {
                    context: {
                        scope: s,
                        conversationId: id,
                        promptId: prompt,
                        isTerminal: () => terminal,
                        getStreamRequestId: () => rid,
                    },
                    flush: () => {},
                    ownsStreamForCurrentIdentity: () => active,
                    lastMessageId: seen,
                    hasAsyncHandoff: handoff,
                    completeMessageStream: (stream, reason) => {
                        calls.push([stream === rid, reason]);
                    },
                },
                head,
            );
            capture.push([k, calls.length !== count]);
        };
        confirm("different-prompt", { prompt: uuid() });
        confirm("superseded", { active: false });
        confirm("handoff", { handoff: true });
        confirm("wrong-message", { head: uuid() });
        confirm("already-closed", { terminal: true });
        confirm("saved-current");
        data[source].saveChecks = capture;
        data[source].savedSignals = calls;
        data[source].accepted = a._E(s, id, rid);
        read("messageCompletion");
        data[source].duplicate = a._E(s, id, rid);
        a.FO(s, id, { streamRequestId: rid, status: "completed" });
        read("requestSettled");
        a.HW({ scope: s, conversationId: id, markUnread: false });
        read("closed");
        messages({
            ...reply,
            metadata: {
                ...reply.metadata,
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
                        data: {
                            questions: [
                                { question: "a", type: "free_text", free_text_placeholder: "a" },
                            ],
                        },
                    },
                ],
            },
        });
        read("questions");
        confirm("blocking-widget");
        messages({
            ...reply,
            metadata: {
                ...reply.metadata,
                codex_request_user_input_async: {
                    item_id: "item",
                    questions: [{ title: "Input" }],
                },
            },
        });
        read("asyncForm");
        const toolId = uuid();
        messages(
            reply,
            make(toolId, "tool", {
                author: { role: "tool", name: "test" },
                channel: "commentary",
                recipient: "assistant",
                metadata: {
                    jit_plugin_data: {
                        from_server: {
                            type: "confirm_action",
                            body: {
                                actions: [
                                    { type: "allow", allow: { target_message_id: toolId } },
                                    { type: "deny", deny: { target_message_id: toolId } },
                                ],
                                operation: "fixture",
                            },
                        },
                    },
                },
            }),
        );
        read("approval");
        messages(
            reply,
            make(uuid(), "tool", {
                author: { role: "tool", name: "test" },
                channel: "commentary",
                recipient: "assistant",
                metadata: {
                    jit_plugin_data: {
                        from_server: {
                            type: "confirm_action",
                            body: {
                                codex_mcp_elicitation: { kind: "mcpToolCall", status: "pending" },
                            },
                        },
                    },
                },
            }),
        );
        read("pendingMcp");
        messages({ ...reply, metadata: { ...reply.metadata, trigger_async_ux: true } });
        read("handoffOnly");
        for (const n of [1, 3, 5, 6, 7]) {
            put(p.AZ, n);
            read("async" + n);
        }
        put(p.AZ, null);
        messages({ ...reply, metadata: { ...reply.metadata, is_complete: false } });
        read("incompleteFlag");
        messages({
            ...reply,
            metadata: { ...reply.metadata, finish_details: { type: "interrupted" } },
        });
        read("interruption");
        messages({ ...reply, metadata: { ...reply.metadata, clientOnlyMessage: true } });
        read("clientOnly");
        messages({ ...reply, channel: "analysis" });
        read("analysis");
        messages(reply);
        put(p.AZ, 3);
        put(p.s6, rid);
        put(p.Ss, "streaming");
        read("activeAgain");
        put(p.AZ, null);
        put(p.s6, null);
        put(p.Ss, "idle");
        put(g.Z6, { requestId: rid, result: "cancelled" });
        read("stop");
        put(g.Z6, { requestId: rid, result: "failed" });
        read("failed");
        put(g.Z6, { requestId: rid, result: "completed", terminalMessageId: f });
        read("boundHistory");
        messages(reply, make(uuid(), "user"));
        read("nextUser");
        put(g.yI, uuid());
        put(p.Ss, "streaming");
        put(p.s6, uuid());
        read("newRequest");
        put(p.Q8, false);
        read("evicted");
        const retryId = uuid();
        put(p.Q8, true);
        put(p.Zv, f);
        messages(reply);
        put(p.s6, retryId);
        put(p.Ss, "streaming");
        put(g.Z6, null);
        put(p.MS, null);
        put(p.QJ, null);
        const handler = {
            context: {
                source: {
                    type: "submission",
                    renderTracker: { onMessageStreamComplete: () => {} },
                    onMessageStreamComplete: () => {},
                },
                scope: s,
                requestId: u,
                conversationId: id,
                turnAnalytics: { turnTraceId: uuid() },
                isTemporaryChat: true,
                getStreamRequestId: () => retryId,
                ownsStream: () => true,
                isTerminal: () => true,
            },
            notifyCompletion() {
                this.notified = true;
            },
        };
        l("O1GF").Y.prototype.completeMessageStream.call(handler, retryId, "marker");
        data[source].flow = {
            source: handler.messageStreamCompletion?.source,
            notified: !!handler.notified,
            lt: get(a.LT) === retryId,
            ms: get(p.MS) === retryId,
            requestDone: get(a.rG) != null,
            result: get(a.i4)?.result,
            status: get(a.F1),
        };
        put(p.Q8, false);
    }
    data.matrix = inputs.map((x) => {
        const id = x.session,
            get = (atom) => s.get(atom, id),
            put = (atom, v) => s.set(atom, id, v);
        put(p.Q8, !!x.mapping);
        put(p.f4, x.origin);
        put(p.wb, x.mapping ?? {});
        put(p.Zv, x.node);
        put(p.Ss, x.raw);
        put(p.AZ, x.async);
        put(p.s6, x.LT);
        put(p.MS, x.MS);
        put(g.Z6, x.i4);
        put(p.QJ, x.rG);
        put(g.yI, x.attempt);
        put(p.Dm, x.optimistic ? { [x.turn]: { isOptimistic: true } } : {});
        put(p.yI, x.optimistic ? { metadata: { messageId: x.turn } } : null);
        const xs = get(l("CTBG").g4),
            head = x.mapping?.[x.node]?.message,
            wait = get(ask.T4);
        const selected = classify(xs, x.turn, new Set(x.start?.excluded ?? []));
        return {
            X: selected?.outcome ?? null,
            selected: !!selected && selected.message.id === x.node,
            F1: get(a.F1),
            H: get(a.H),
            xG: get(a.xG),
            preview: get(preview),
            blocking: wait?.nativeRequestMetadata?.is_blocking === true,
            approval: head != null && l("lIsV").X_(head)?.item?.type === "chatgpt-tool-approval",
        };
    });
    return data;
}
let app;
try {
    app = connect(await until(async () => (await targets())[0], "isolated target"));
    await until(
        async () => {
            await app.button("Skip");
            return app.evaluate('!!document.querySelector("[data-app-shell-workspace]")');
        },
        "native shell",
        35000,
    );
    let http = 0,
        ws = 0;
    await app.send("Network.enable", { maxPostDataSize: 0 });
    const off = app.onEvent((event, msg) => {
        if (event === "Network.requestWillBeSent" && /^https?:/.test(msg.request.url)) http++;
        if (event === "Network.webSocketCreated") ws++;
    });
    const result = await app.call(
        experiment,
        matrix.map((x) => x.input),
    );
    off();
    console.log(JSON.stringify({ ...result, http, ws }));
} finally {
    app?.close();
    model.close();
}
