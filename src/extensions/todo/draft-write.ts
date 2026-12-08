import type { TodoCard } from "./service.js";

export type TodoDraftWrite = { operation: string; card: TodoCard } & (
    | { kind: "save" | "saved" | "checking" }
    | { kind: "failed"; message: string }
);
