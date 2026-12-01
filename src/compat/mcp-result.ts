export function privateResultField(action: string) {
    if (action === "PreviewReply") return "previewReply";
    if (action === "ArchiveRead") return "archivedConversation";
    return undefined;
}
