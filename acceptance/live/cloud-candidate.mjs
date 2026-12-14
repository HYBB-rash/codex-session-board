import {
    cloudActivity,
    hasCloudHandoff,
    isCloudWait,
} from "../../src/extensions/cloud-activity.ts";
import { isCloudHandoffStatus } from "../../src/extensions/cloud-directory.ts";
import { selectedPath } from "../../src/extensions/desktop/cloud-bound-turns.ts";
import {
    contradictsSuccess,
    observeStream,
    startStream,
} from "../../src/extensions/desktop/cloud-stream.ts";
import { observeCloudRecord } from "../../src/extensions/lifecycle.ts";

function finalShape(message) {
    const metadata = message.metadata ?? {};
    return (
        message.channel === "final" &&
        message.recipient === "all" &&
        (!Object.hasOwn(metadata, "is_complete") || metadata.is_complete === true) &&
        (!Object.hasOwn(metadata, "finish_details") || metadata.finish_details?.type === "stop") &&
        (message.update_time === null || !Object.hasOwn(message, "update_time")) &&
        ![
            "clientOnlyMessage",
            "async_source",
            "is_temporal_turn",
            "stopped_response",
            "jit_plugin_data",
            "elicitation_metadata",
        ].some((key) => metadata[key])
    );
}

function eligible(get, turn, stream) {
    const input = get("fY"),
        ack = get("Dm")?.[turn];
    return (
        stream.attempt != null &&
        get("R1") === stream.attempt &&
        input?.promptMessageId === turn &&
        input.requestId === turn &&
        !input.retryPending &&
        !input.isTemporaryChat &&
        ack?.isOptimistic === false &&
        ack.omittedErrorChildCount === 0 &&
        get("iU") === null
    );
}

function closed(get, turn, stream, head) {
    return (
        !contradictsSuccess(get, turn, head, stream) &&
        get("LT") === null &&
        get("MS") === stream.id &&
        get("rG")?.status === "completed" &&
        get("i4")?.result === "completed" &&
        get("F1") === "idle" &&
        !get("H") &&
        !get("xG") &&
        get("r4") === null &&
        !get("Wb") &&
        get("HZ") === null &&
        get("gh") === null
    );
}

function start(get, turn) {
    const stream = startStream(get, turn);
    if (!stream || !eligible(get, turn, stream)) return;
    const tree = get("Jv"),
        prompt = selectedPath(tree, turn, turn);
    if (!prompt || !prompt.at || tree[turn].message.author.role !== "user") return;
    return {
        turn,
        stream,
        prompt,
        excluded: new Set(Object.keys(tree)),
        origin: get("uh"),
        project: get("zn"),
    };
}

function candidate(get, binding, activity, head) {
    const { stream, turn, prompt, excluded } = binding;
    const path = selectedPath(get("Jv"), head, turn);
    if (
        !path ||
        path.parent !== prompt.parent ||
        path.at !== prompt.at ||
        activity?.turnId !== turn
    )
        return;
    if (!eligible(get, turn, stream) || binding.handoff || !closed(get, turn, stream, head)) return;
    if (stream.selected !== head || activity.pendingReply !== head || excluded.has(head)) return;
    const exact = get("strict")(get("trail"), turn, excluded);
    binding.strict = { outcome: exact?.outcome ?? null, matches: exact?.message?.id === head };
    if (exact?.outcome !== "success" || exact.message.id !== head || !finalShape(exact.message))
        return;
    const { pendingReply, ...confirmed } = activity;
    return {
        ...confirmed,
        verifiedReply: head,
        phase: {
            turnId: turn,
            terminal: true,
            at: null,
            state: "review",
            reason: "review",
            key: JSON.stringify([turn, "review", ["message", head]]),
        },
    };
}

function check(get, binding) {
    const { stream, turn } = binding;
    const head = get("Od"),
        mapping = get("Jv");
    if (get("uh") !== binding.origin || get("zn") !== binding.project || !get("fl"))
        binding.lost = true;
    if (hasCloudHandoff(mapping?.[head]?.message) || isCloudHandoffStatus(get("r4")))
        binding.handoff = true;
    if (!observeStream(get, stream, turn)) binding.lost = true;
    if (binding.lost) return;
    const activity = cloudActivity({ mapping, current_node: head }, get("H"));
    if (activity?.turnId !== turn) return;
    if (isCloudWait(activity) || activity.phase?.state === "in_progress") return activity;
    return candidate(get, binding, activity, head);
}

function trackRequests() {
    let bound,
        initialized = false,
        inherited;
    return (get) => {
        const turn = get("fY")?.promptMessageId,
            request = get("LT");
        if (!initialized) {
            inherited = request;
            initialized = true;
        }
        if (turn && request && request !== inherited && bound?.stream.id !== request) {
            const next = start(get, turn);
            if (next) bound = next;
        }
        return bound;
    };
}

function snapshot(bound, activity, record) {
    const verified = activity?.phase && record?.execution?.key === activity.phase.key;
    return {
        at: performance.now(),
        turn: bound.turn,
        request: bound.stream.id,
        attempt: bound.stream.attempt,
        linked: bound.stream.selected,
        lost: !!bound.lost,
        handoff: !!bound.handoff,
        strict: bound.strict,
        execution: verified ? record.execution.state : null,
        reply: verified ? activity.verifiedReply : undefined,
        time: verified ? record.execution.at : undefined,
        version: record?.version,
    };
}

function watchConversation(read, publish) {
    let record, timer, last;
    const track = trackRequests();
    function inspect(get, reread = false) {
        const bound = track(get);
        if (!bound) return;
        const activity = check(get, bound);
        const key = activity?.phase?.terminal
            ? JSON.stringify([bound.stream.id, activity.phase.key])
            : null;
        if (key !== last) {
            clearTimeout(timer);
            last = key;
            if (key) timer = setTimeout(() => inspect(read, true), 1000);
            reread = false;
        }
        if (key && !reread) return;
        if (activity) record = observeCloudRecord(record, activity, 0) ?? record;
        publish(snapshot(bound, activity, record));
    }
    return { inspect, stop: () => clearTimeout(timer) };
}

export async function observe() {
    const script = document.querySelector('script[type=module][src*="/assets/348410."]');
    const load = (await import(script.src)).__webpack_require__;
    const scope = load("iDH4").lv().scope,
        branch = load("Kktf");
    const atoms = {
        ...branch,
        Dm: load("p0Ph").Dm,
        MS: load("p0Ph").MS,
        R1: load("PFzG").R1,
        trail: load("CTBG").g4,
    };
    const strict = load("CG6G").X;
    const active = new Map(),
        events = [];
    const read = (reader, id) => (key) => (key === "strict" ? strict : reader.get(atoms[key], id));
    const stop = scope.watch((reader) => {
        const ids = new Set(reader.get(branch.mD).map((key) => reader.get(branch.jS, key)));
        for (const [id, observer] of active)
            if (!ids.has(id)) {
                observer.stop();
                active.delete(id);
            }
        for (const id of ids) {
            if (!active.has(id))
                active.set(
                    id,
                    watchConversation(read(scope, id), (event) => events.push({ id, ...event })),
                );
            active.get(id).inspect(read(reader, id));
        }
    });
    return {
        read: () => events,
        stop() {
            stop();
            for (const observer of active.values()) observer.stop();
        },
    };
}
