export interface ArchiveTextMessage {
    id: string;
    role: "userMessage" | "agentMessage";
    text: string;
}

export interface ArchiveTranscript {
    turns: {
        id: string;
        messages: ArchiveTextMessage[];
    }[];
}
