import { object } from "../object.js";

type Entry = {
    author?: unknown;
    metadata?: unknown;
    id?: unknown;
    content?: unknown;
    status?: unknown;
};

function pluginData(data: unknown) {
    const metadata = object<"jit_plugin_data" | "elicitation_metadata">(data);
    return object<"from_server" | "from_client">(
        metadata?.jit_plugin_data ??
            object<"plugin_data">(metadata?.elicitation_metadata)?.plugin_data,
    );
}

function needsApproval(data: unknown) {
    const request = object<"type" | "body">(pluginData(data)?.from_server);
    if (request?.type !== "confirm_action" && request?.type !== "approve_tool_in_context_scope")
        return false;
    const body = object<"codex_mcp_elicitation" | "actions">(request.body);
    const elicitation = object<"status">(body?.codex_mcp_elicitation);
    if (elicitation?.status != null) return elicitation.status === "pending";
    return Array.isArray(body?.actions) && body.actions.length > 0;
}

function blockingRequest(value: unknown) {
    const request = object<"request_id" | "is_blocking" | "status">(value);
    if (request?.status === "pending" && request.is_blocking === true) return request.request_id;
    return undefined;
}

function questionId(data: unknown) {
    const metadata = object<"codex_request_user_input" | "content_references">(data);
    const request = blockingRequest(metadata?.codex_request_user_input);
    if (request != null) return request;
    if (!Array.isArray(metadata?.content_references)) return;
    for (const reference of metadata.content_references) {
        const widget = object<"type" | "category" | "data">(reference);
        if (
            widget?.type !== "client_defined_widget" ||
            (widget.category !== "ask_user_input" && widget.category !== "ask_user_input_v2")
        )
            continue;
        const id = blockingRequest(
            object<"codex_request_user_input">(widget.data)?.codex_request_user_input,
        );
        if (id != null) return id;
    }
    return undefined;
}

function asyncRequest(data: unknown) {
    const input = object<"item_id" | "questions">(
        object<"codex_request_user_input_async">(data)?.codex_request_user_input_async,
    );
    if (
        typeof input?.item_id === "string" &&
        input.item_id &&
        Array.isArray(input.questions) &&
        input.questions.length &&
        input.questions.every((q) => typeof object<"title">(q)?.title === "string")
    )
        return input.questions.map((_, index) =>
            JSON.stringify(["request_user_input_async", input.item_id, index]),
        );
    return undefined;
}

export function requestOnMessage(entry: Entry) {
    const author = object<"role" | "name">(entry.author);
    if (author?.role === "tool" && needsApproval(entry.metadata))
        return { kind: "approval" as const, ids: [entry.id] };
    if (
        author?.role === "assistant" ||
        (author?.role === "tool" && author.name === "request_user_input")
    ) {
        const id = questionId(entry.metadata);
        if (id != null) return { kind: "input" as const, ids: [id] };
        const ids = asyncRequest(entry.metadata);
        if (ids) return { kind: "async" as const, ids };
    }
    return undefined;
}

function answeredQuestions(content: unknown) {
    const parts = object<"parts">(content)?.parts;
    if (!Array.isArray(parts) || parts.length !== 1 || typeof parts[0] !== "string") return [];
    const match =
        /^<send_user_message_question_reply>(.*)<\/send_user_message_question_reply>$/s.exec(
            parts[0].trim(),
        );
    if (!match?.[1]) return [];
    try {
        const value: unknown = JSON.parse(match[1]);
        return (Array.isArray(value) ? value : [value]).flatMap((item) => {
            const reply = object<"questionItemId" | "answer" | "question">(item);
            return typeof reply?.answer === "string" && typeof reply.question === "string"
                ? [reply.questionItemId]
                : [];
        });
    } catch {
        return [];
    }
}

function acceptedResponse(entry: Entry) {
    if (object<"role">(entry.author)?.role !== "user" || entry.status !== "finished_successfully")
        return;
    const data = object<
        | "codex_request_user_input_response"
        | "codex_mcp_elicitation_response"
        | "codex_optimistic_steering_user"
        | "clientOnlyMessage"
    >(entry.metadata);
    if (data?.codex_optimistic_steering_user || data?.clientOnlyMessage) return;
    return {
        approval: object<"target_message_id">(
            pluginData(data)?.from_client ?? data?.codex_mcp_elicitation_response,
        )?.target_message_id,
        input: object<"request_id">(data?.codex_request_user_input_response)?.request_id,
        async: answeredQuestions(entry.content),
    };
}

function openRequest(entry: Entry, turn: string) {
    const request = requestOnMessage(entry);
    if (!request || typeof entry.id !== "string" || !entry.id) return;
    const waiting = request.kind === "async" ? ("input" as const) : request.kind;
    return {
        ...request,
        waiting,
        key: JSON.stringify([turn, "blocked", ["waiting", waiting, entry.id]]),
    };
}

export function turnRequests(messages: Entry[], turn: string) {
    const resolved: string[] = [];
    const handled = {
        approval: new Set<unknown>(),
        input: new Set<unknown>(),
        async: new Set<unknown>(),
    };
    for (const entry of messages) {
        const request = openRequest(entry, turn);
        if (request?.ids.some((id) => !handled[request.kind].has(id))) return { request, resolved };
        if (request) resolved.push(request.key);
        const response = acceptedResponse(entry);
        if (!response) continue;
        if (response.approval) handled.approval.add(response.approval);
        if (response.input != null) handled.input.add(response.input);
        for (const id of response.async) handled.async.add(id);
    }
    return { request: undefined, resolved };
}
