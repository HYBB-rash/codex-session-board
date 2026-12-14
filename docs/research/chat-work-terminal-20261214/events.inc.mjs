import { heldQuestion } from "./cases.mjs";
import { readFileSync, readlinkSync } from "node:fs";
import { linuxOwnsPort } from "../../dist/installer/official/linux-process.js";
const pid = Number(process.env.APP_PID);
assert.match(process.env.HOME, /^\/tmp\/tmp\.[A-Za-z0-9]+$/);
assert.ok(pid > 1 && readFileSync("/proc/1/cmdline", "utf8").includes("xvfb-run"));
assert.equal(readlinkSync(`/proc/${pid}/exe`), "/usr/lib/chatgpt/ChatGPT");
assert(linuxOwnsPort(Number(process.env.APP_CDP_PORT), pid));
function watch() {
    const { lab } = window,
        { load, scope, row, get, status } = lab,
        id = row.threadId,
        t0 = performance.now();
    lab.events = [];
    lab.attempt = null;
    lab.prior = new Set(Object.keys(get("Jv") ?? {}));
    lab.sequence = 0;
    lab.handedOff = false;
    lab.snap = (stage) => {
        const key = get("Od"),
            stream = lab.stream?.requestId,
            tree = get("Jv"),
            m = tree?.[key]?.message,
            U = lab.input?.id,
            trail = scope.get(load("CTBG").g4, id);
        const result = load("CG6G").X(trail, U, new Set()),
            ask = scope.get(load("J3Mi").T4, id);
        const classified = scope.get(load("qoBe").rs, id),
            attempt = scope.get(load("PFzG").R1, id);
        if (stage === "echo") lab.attempt = attempt;
        if (m?.metadata?.trigger_async_ux || get("r4") != null) lab.handedOff = true;
        const current =
            m?.author.role === "assistant" &&
            m.channel === "final" &&
            m.recipient === "all" &&
            m.end_turn === true &&
            m.status === "finished_successfully";
        const exact = load("CG6G").X(trail, U, lab.prior);
        const bind =
            lab.attempt != null &&
            attempt === lab.attempt &&
            !!U &&
            get("fY")?.promptMessageId === U &&
            get("fY")?.requestId === U &&
            status("Dm")?.[U]?.isOptimistic === false;
        const accepted =
            !!stream && get("rG")?.streamRequestId === stream && get("rG")?.status === "completed";
        const resultBound =
            !!stream && get("i4")?.requestId === stream && get("i4")?.result === "completed";
        const consistent =
            !!key &&
            !!U &&
            trail?.findLast((m) => m.author.role === "user")?.id === U &&
            exact?.message.id === key &&
            exact?.outcome === "success";
        const selected = key === lab.answer?.id;
        if (stage === "final") lab.linked = selected && stream != null && get("LT") === stream;
        const ready =
            current &&
            consistent &&
            bind &&
            lab.linked &&
            get("F1") === "idle" &&
            !get("H") &&
            !get("xG") &&
            !get("LT") &&
            get("iU") == null &&
            !get("Wb") &&
            get("HZ") == null &&
            get("gh") == null &&
            accepted &&
            resultBound &&
            !lab.handedOff &&
            !ask?.nativeRequestMetadata?.is_blocking &&
            !m?.metadata?.codex_request_user_input_async &&
            !m?.metadata?.clientOnlyMessage &&
            m?.metadata?.is_complete !== false;
        const verified = !!ready && key === lab.lastReady;
        lab.lastReady = ready ? key : null;
        const p = {
            stage,
            current: !!current,
            consistent: !!consistent,
            bind,
            accepted,
            resultBound,
            linked: !!lab.linked,
            ready: !!ready,
            verified,
            ms: Math.round((performance.now() - t0) * 10) / 10,
            F1: get("F1"),
            H: get("H"),
            xG: get("xG"),
            async: get("r4"),
            lt: get("LT") != null,
            own: stream != null && get("LT") === stream,
            msMatch: !!stream && status("MS") === stream,
            request: get("rG")?.status ?? null,
            receipt:
                !!stream &&
                get("rG")?.streamRequestId === stream &&
                get("i4")?.requestId === stream &&
                status("MS") === stream,
            result: get("i4")?.result ?? null,
            selected: key === lab.answer?.id,
            submitted: !!U && get("fY")?.promptMessageId === U,
            echo: !!U && status("Dm")?.[U]?.isOptimistic === false,
            role: m?.author.role ?? null,
            success: m?.status === "finished_successfully" && m?.end_turn === true,
            dated: m?.update_time != null,
            X: result?.outcome ?? null,
            preview: classified,
            blocking: ask?.nativeRequestMetadata?.is_blocking === true,
            approval: m != null && load("lIsV").X_(m)?.item?.type === "chatgpt-tool-approval",
        };
        lab.events.push(p);
        return p;
    };
    lab.lastReady = null;
    lab.linked = false;
    lab.stream = null;
    lab.input = null;
    lab.answer = null;
    return lab.snap("before");
}
function stimulus({ mode, phase, widget }) {
    const { lab } = window,
        { row, input, get, message, stream, event, scope, load, snap } = lab;
    const { options, requestId } = stream;
    if (phase === "echo") return snap("echo");
    if (phase === "delta") {
        const partial = message("assistant", input.id, false);
        lab.partial = partial;
        event({ type: "message", message: partial });
        return snap("delta");
    }
    if (phase === "tool") {
        const t = message("tool", get("Od"), true);
        t.channel = "commentary";
        t.recipient = "assistant";
        event({ type: "message", message: t });
        return snap("tool");
    }
    if (phase === "final") {
        const a = message("assistant", get("Od"), true);
        if (mode === "dated" || mode === "datedWait" || mode === "workShapeDated")
            a.update_time = Date.now() / 1000;
        if (mode === "workShape" || mode === "workShapeDated") {
            delete a.metadata.is_complete;
            delete a.metadata.finish_details;
        }
        if (mode === "question" || mode === "datedWait") Object.assign(a.metadata, widget);
        if (mode === "approval") {
            a.author = { role: "tool", name: "fixture" };
            a.channel = "commentary";
            a.recipient = "assistant";
            a.metadata.jit_plugin_data = {
                from_server: {
                    type: "confirm_action",
                    body: {
                        operation: "fixture",
                        actions: [
                            { type: "allow", allow: { target_message_id: a.id } },
                            { type: "deny", deny: { target_message_id: a.id } },
                        ],
                    },
                },
            };
        }
        if (mode === "handoffFlag") a.metadata.trigger_async_ux = true;
        lab.answer = a;
        event({ type: "message", message: a });
        return snap("final");
    }
    if (phase === "main")
        event({
            type: "main-stream-complete",
            info: {
                type: "main_stream_complete",
                conversation_id: row.threadId,
                turn_exchange_id: crypto.randomUUID(),
            },
        });
    if (phase === "handoff") event({ type: "async-status", asyncStatus: 7 });
    if (phase === "marker") event({ type: "complete" });
    if (phase === "close") options.onComplete({ requestId, reason: "done" });
    if (phase === "cancel") {
        load("bGxe").SY(scope, row.threadId);
        options.onComplete({ requestId, reason: "aborted" });
    }
    if (phase === "error")
        options.onError({
            type: "fetch-stream-error",
            requestId,
            error: "isolated rejected",
            errorCode: "fixture_denied",
            responseStatus: 400,
            canRetry: false,
        });
    return snap(phase);
}
const app = connect(await until(async () => (await targets())[0], "renderer"));
try {
    const owner = await seedIdentity(app);
    await app.call(prepare, owner);
    await app.evaluate(`(async()=>{if(!lab.load.m.qoBe)await lab.load.e(599675)})()`);
    let http = 0,
        ws = 0,
        conv = 0;
    await app.send("Network.enable", { maxPostDataSize: 0 });
    const off = app.onEvent((t, m) => {
        if (t === "Network.requestWillBeSent" && /^https?:/.test(m.request.url)) {
            http++;
            if (/\/conversation(s)?(\/|$|\?)/.test(new URL(m.request.url).pathname)) conv++;
        }
        if (t === "Network.webSocketCreated") ws++;
    });
    const read = boardReader(app, owner);
    for (const origin of [null, "tpp"])
        for (const mode of [
            "normal",
            "workShape",
            "workShapeDated",
            "long",
            "dated",
            "question",
            "datedWait",
            "approval",
            "handoff",
            "handoffFlag",
            "cancel",
            "tools",
            "nomarker",
            "error",
        ]) {
            const id = await app.call(reset, origin);
            await app.call(watch);
            await read(id);
            const first = await app.call(start, { mode, round: 0 });
            assert(first.bound && first.accepted);
            const trigger = (phase) => app.call(stimulus, { mode, phase, widget: heldQuestion });
            const card = async () => {
                const x = await read(id);
                return {
                    state: x.state,
                    execution: x.execution ?? null,
                    archive: x.archive,
                    dispatch: x.dispatch,
                    version: x.version,
                    reads: x.reads,
                };
            };
            await trigger("echo");
            const running = await card();
            if (mode === "long") {
                for (let i = 0; i < 3; i++) {
                    await trigger("delta");
                    await sleep(740);
                }
            }
            if (mode === "tools") {
                await trigger("delta");
                await sleep(120);
                await trigger("tool");
                await sleep(60);
                await trigger("tool");
            }
            if (mode === "cancel" || mode === "error") await trigger(mode);
            else {
                await trigger("final");
                await trigger("main");
                if (mode === "handoff") await trigger("handoff");
                if (mode !== "nomarker") await trigger("marker");
                await sleep(28);
                await trigger("close");
            }
            const since = performance.now();
            await app.evaluate("lab.snap('verify')");
            const early = await card();
            const earlyMs = Math.round(performance.now() - since);
            await sleep(1075);
            const late = await card();
            const lateMs = Math.round(performance.now() - since);
            const trace = await app.evaluate(`lab.snap('reread'); lab.events`);
            console.log(
                JSON.stringify({
                    local: "official-renderer-controlled-transport",
                    source: origin ? "work" : "chat",
                    mode,
                    bound: first.bound,
                    accepted: first.accepted,
                    running,
                    early,
                    late,
                    earlyMs,
                    lateMs,
                    trace,
                }),
            );
        }
    off();
    console.log(JSON.stringify({ local: "network-attempts", http, ws, conv }));
} finally {
    app.close();
    model.close();
    model.closeAllConnections();
}
