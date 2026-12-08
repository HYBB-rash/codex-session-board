import { object } from "../object.js";
import { type Phase, runtimeState } from "./activity.js";

export interface CloudActivity {
    turnId: string | null;
    phase: Phase | null;
    replyAt: number | null;
}

type Message = NonNullable<ReturnType<typeof message>>;

export function cloudTime(value: unknown): number | null {
    const seconds = typeof value === "string" ? Date.parse(value) / 1000 : value;
    return typeof seconds === "number" &&
        Number.isFinite(seconds) &&
        seconds > 0 &&
        seconds <= 8640000000000
        ? seconds
        : null;
}

function message(value: unknown) {
    return object<
        | "id"
        | "author"
        | "status"
        | "recipient"
        | "channel"
        | "metadata"
        | "content"
        | "end_turn"
        | "create_time"
        | "update_time"
    >(value);
}

function selectedMessages(value: unknown): Message[] | null {
    const detail = object<"mapping" | "current_node">(value);
    const mapping = object(detail?.mapping);
    if (!mapping || typeof detail?.current_node !== "string") return null;
    const seen = new Set<string>();
    const messages: Message[] = [];
    let id: unknown = detail.current_node;
    while (typeof id === "string") {
        if (seen.has(id) || seen.size >= 5000 || !Object.hasOwn(mapping, id)) return null;
        const node = object<"parent" | "message">(mapping[id]);
        if (!node) return null;
        seen.add(id);
        const entry = message(node.message);
        if (entry) messages.push(entry);
        id = node.parent;
    }
    return id == null ? messages : null;
}

const role = (entry: Message) => object<"role">(entry.author)?.role;
const meta = (entry: Message) =>
    object<"finish_details" | "is_visually_hidden_from_conversation" | "is_complete">(
        entry.metadata,
    );
const visible = (entry: Message) => meta(entry)?.is_visually_hidden_from_conversation !== true;

function finalReply(entry: Message): boolean {
    const content = object<"parts">(entry.content);
    return (
        role(entry) === "assistant" &&
        visible(entry) &&
        entry.status === "finished_successfully" &&
        entry.end_turn === true &&
        (entry.recipient == null || entry.recipient === "all") &&
        (entry.channel == null || entry.channel === "final") &&
        meta(entry)?.is_complete !== false &&
        Array.isArray(content?.parts) &&
        content.parts.some((part) => typeof part === "string" && part.trim().length > 0)
    );
}

function interrupted(entry: Message) {
    if (role(entry) !== "assistant") return false;
    return object<"type">(meta(entry)?.finish_details)?.type === "interrupted";
}

export function cloudActivity(value: unknown, running: boolean): CloudActivity | null {
    const messages = selectedMessages(value);
    if (!messages) return null;
    const promptIndex = messages.findIndex((entry) => role(entry) === "user" && visible(entry));
    const reply = messages.find(finalReply);
    const replyAt = cloudTime(reply?.update_time);
    const prompt = messages[promptIndex];
    if (typeof prompt?.id !== "string" || !prompt.id) return { turnId: null, phase: null, replyAt };
    const terminal = messages
        .slice(0, promptIndex)
        .find((entry) => interrupted(entry) || finalReply(entry));
    const status = running
        ? "inProgress"
        : terminal && (interrupted(terminal) ? "interrupted" : "completed");
    const at = cloudTime(running ? prompt.create_time : terminal?.update_time);
    const decision =
        status && runtimeState({ type: running ? "active" : "idle" }, { status, completedAt: at });
    const phase = decision
        ? {
              ...decision,
              turnId: prompt.id,
              key: JSON.stringify([prompt.id, decision.state, []]),
              at,
              terminal: !running,
          }
        : null;
    return { turnId: prompt.id, phase, replyAt };
}
