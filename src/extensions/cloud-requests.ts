import { object, sameJsonValue } from "../object.js";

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

export interface RequestIdentity {
    message: string;
    ids: readonly string[];
    single?: string;
}

export function additionalRequests(
    previous: readonly RequestIdentity[] | undefined,
    current: readonly RequestIdentity[] | undefined,
) {
    return (current ?? []).filter(
        (request) => !previous?.some((item) => sameJsonValue(item, request)),
    );
}

export function validRequests(value: unknown): value is RequestIdentity[] {
    return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((item) => {
            const request = object<"message" | "ids" | "single">(item);
            return (
                typeof request?.message === "string" &&
                !!request.message &&
                Array.isArray(request.ids) &&
                request.ids.length > 0 &&
                request.ids.every((id) => typeof id === "string" && !!id) &&
                (request.single === undefined ||
                    (request.ids.length === 1 && typeof request.single === "string"))
            );
        })
    );
}

export interface ResponsePath {
    messages: readonly string[];
    answers: readonly [string, number][];
}

const key = (...parts: unknown[]) => JSON.stringify(parts);
function identifier(value: unknown): value is string | number {
    return (
        (typeof value === "string" && value.length > 0) ||
        (typeof value === "number" && Number.isFinite(value))
    );
}

function blockingRequest(value: unknown) {
    const request = object<"request_id" | "is_blocking" | "status" | "question_ids">(value);
    if (request?.status !== "pending" || request.is_blocking !== true) return;
    const { request_id: id, question_ids: questions } = request;
    if (!identifier(id)) return;
    if (!Array.isArray(questions) || !questions.length) return { ids: [key("request", id)] };
    if (!questions.every(identifier)) return { ids: [key("unverified", id)] };
    return {
        ids: questions.map((q) => key("input", id, q)),
        ...(questions.length === 1 && { single: key("single", id) }),
    };
}

function question(data: unknown) {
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
            key("async", key("request_user_input_async", input.item_id, index)),
        );
    return undefined;
}

export function requestOnMessage(entry: Entry) {
    const author = object<"role" | "name">(entry.author);
    if (author?.role === "tool" && needsApproval(entry.metadata))
        return { kind: "approval" as const, ids: [key("approval", entry.id)] };
    if (
        author?.role === "assistant" ||
        (author?.role === "tool" && author.name === "request_user_input")
    ) {
        const input = question(entry.metadata);
        if (input) return { kind: "input" as const, ...input };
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
            return typeof reply?.answer === "string" &&
                reply.answer.trim() &&
                typeof reply.question === "string" &&
                typeof reply.questionItemId === "string"
                ? [key("async", reply.questionItemId)]
                : [];
        });
    } catch {
        return [];
    }
}

function answeredInputs(value: unknown) {
    const input = object<"request_id" | "answers">(value);
    if (!input || !identifier(input.request_id)) return [];
    const id = input.request_id;
    if (!Object.hasOwn(input, "answers")) return [key("request", id), key("single", id)];
    const questions = Object.entries(object(input.answers) ?? {}).flatMap(([question, entry]) => {
        const answers = object<"answers">(entry)?.answers;
        return Array.isArray(answers) && answers.some((a) => typeof a === "string" && a.trim())
            ? [key("input", id, question)]
            : [];
    });
    return questions.length ? [key("request", id), ...questions] : [];
}

function acceptedResponse(entry: Entry) {
    if (entry.status !== "finished_successfully" || typeof entry.id !== "string" || !entry.id)
        return [];
    const data = object<
        | "codex_request_user_input_response"
        | "codex_mcp_elicitation_response"
        | "codex_optimistic_steering_user"
        | "clientOnlyMessage"
    >(entry.metadata);
    if (data?.codex_optimistic_steering_user || data?.clientOnlyMessage) return [];
    const author = object<"role" | "name">(entry.author);
    const inputs = answeredInputs(data?.codex_request_user_input_response);
    if (author?.role === "tool" && author.name === "request_user_input") return inputs;
    if (author?.role !== "user") return [];
    const target = object<"target_message_id">(
        pluginData(data)?.from_client ?? data?.codex_mcp_elicitation_response,
    )?.target_message_id;
    return [
        ...inputs,
        ...answeredQuestions(entry.content),
        ...(typeof target === "string" ? [key("approval", target)] : []),
    ];
}

function openRequest(entry: Entry, turn: string) {
    const request = requestOnMessage(entry);
    if (!request || typeof entry.id !== "string" || !entry.id) return;
    const { kind, ...ids } = request;
    const waiting = kind === "async" ? ("input" as const) : kind;
    return {
        identity: { message: entry.id, ...ids },
        waiting,
        key: key(turn, "blocked", ["waiting", waiting, entry.id]),
    };
}

function answered(request: RequestIdentity, receipts: Map<string, number>, position: number) {
    const received = (id: string) => (receipts.get(id) ?? Infinity) < position;
    return (
        (request.single !== undefined && received(request.single)) || request.ids.every(received)
    );
}

export function answersRequests(requests: readonly RequestIdentity[], path?: ResponsePath) {
    if (!path) return false;
    const receipts = new Map(path.answers);
    const positions = new Map(path.messages.map((message, index) => [message, index]));
    return requests.every((request) =>
        answered(request, receipts, positions.get(request.message) ?? -1),
    );
}

export function turnRequests(messages: Entry[], turn: string) {
    const resolved: string[] = [];
    const handled = new Map<string, number>();
    const pending = [];
    for (const [position, entry] of messages.entries()) {
        const request = openRequest(entry, turn);
        if (request) {
            if (answered(request.identity, handled, position)) resolved.push(request.key);
            else pending.push(request);
        }
        for (const id of acceptedResponse(entry)) if (!handled.has(id)) handled.set(id, position);
    }
    const evidence = {
        ...(pending.length && { requests: pending.map((item) => item.identity) }),
        ...(resolved.length && { resolvedRequests: resolved }),
        ...(handled.size && {
            responses: {
                messages: messages.map((entry) => (typeof entry.id === "string" ? entry.id : "")),
                answers: [...handled],
            },
        }),
    };
    return { request: pending[0], evidence };
}
