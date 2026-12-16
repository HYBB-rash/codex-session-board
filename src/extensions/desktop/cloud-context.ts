import { object } from "../../object.js";
import { hasCloudHandoff } from "../cloud-activity.js";
import { requestOnMessage } from "../cloud-requests.js";
import { isUuid } from "./identity.js";

type ContextFields = "author" | "content" | "end_turn";

function contextKind(message: Partial<Record<ContextFields, unknown>>) {
    const author = object<"role" | "name">(message.author);
    if (author?.name != null) return;
    const type = object<"content_type">(message.content)?.content_type;
    if (
        author?.role === "system" &&
        type === "text" &&
        (message.end_turn === null || typeof message.end_turn === "boolean")
    )
        return "system";
    if (message.end_turn !== null) return;
    if (author?.role === "user" && type === "user_editable_context") return "user";
    if (author?.role === "assistant" && type === "model_editable_context") return "model";
    return undefined;
}

function hiddenNode(tree: Record<string, unknown>, id: unknown, parent: string) {
    if (!isUuid(id) || !Object.hasOwn(tree, id)) return;
    const node = object<"id" | "message" | "parent" | "children">(tree[id]);
    if (node?.id !== id || node.parent !== parent || !Array.isArray(node.children)) return;
    const message = object<ContextFields | "id" | "status" | "channel" | "recipient" | "metadata">(
        node.message,
    );
    if (
        message?.id !== id ||
        message.status !== "finished_successfully" ||
        message.channel !== null ||
        message.recipient !== "all"
    )
        return;
    const kind = contextKind(message);
    const meta = object<
        | "is_visually_hidden_from_conversation"
        | "turn_exchange_id"
        | "turn_id"
        | "request_id"
        | "parent_id"
    >(message.metadata);
    if (
        !kind ||
        meta?.is_visually_hidden_from_conversation !== true ||
        hasCloudHandoff(message) ||
        requestOnMessage(message)
    )
        return;
    return { id, kind, meta, children: node.children };
}

type ContextNode = NonNullable<ReturnType<typeof hiddenNode>>;

function linkedContext(
    tree: Record<string, unknown>,
    turn: string,
    first: ContextNode,
    selected: string,
    matches: (node: ContextNode) => boolean,
) {
    const continuation = hiddenNode(tree, selected, turn);
    if (continuation?.kind !== "system" || !matches(continuation)) return false;
    let node: ContextNode | undefined = first;
    let parent = turn;
    for (let depth = 0; node && depth < 500; depth++) {
        if (node.id === selected || node.meta.parent_id !== parent || !matches(node)) return false;
        if (!node.children.length) return continuation.meta.parent_id === node.id;
        if (node.children.length !== 1) return false;
        parent = node.id;
        node = hiddenNode(tree, node.children[0], parent);
    }
    return false;
}

export function nativeContextSibling(
    tree: Record<string, unknown>,
    id: unknown,
    turn: string,
    selected: string,
) {
    const prompt = object<"metadata" | "author">(object<"message">(tree[turn])?.message);
    const meta = object<"turn_exchange_id" | "turn_id" | "request_id">(prompt?.metadata);
    if (object<"role">(prompt?.author)?.role !== "user" || !isUuid(meta?.turn_exchange_id))
        return false;
    const first = hiddenNode(tree, id, turn);
    if (
        !first ||
        first.meta.parent_id !== turn ||
        first.meta.turn_exchange_id !== meta.turn_exchange_id
    )
        return false;
    if (first.kind === "model" && !first.children.length) return true;
    if (first.kind !== "system" || !isUuid(meta.turn_id) || !isUuid(meta.request_id)) return false;
    return linkedContext(
        tree,
        turn,
        first,
        selected,
        (node) =>
            node.meta.turn_exchange_id === meta.turn_exchange_id &&
            node.meta.turn_id === meta.turn_id &&
            node.meta.request_id === meta.request_id,
    );
}
