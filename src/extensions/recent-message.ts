export interface RecentMessage {
    role: "user" | "assistant";
    text: string;
}

export function recentMessage(role: RecentMessage["role"], text: string): RecentMessage {
    if (text.length <= 1000) return { role, text };
    if (role === "assistant") return { role, text: text.slice(0, 1000) };
    const head = text.slice(0, 320).trimEnd(),
        tail = text.slice(-675).trimStart();
    return { role, text: `${head}\n…\n${tail}` };
}
