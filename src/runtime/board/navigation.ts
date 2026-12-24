import type {
    ConversationOpenAttempt,
    ConversationTarget,
    ConversationTools,
    NavigationLayout,
} from "../../navigation/contract.js";
import type { BoardConversation, BoardRequest } from "../../ui/controller.js";
import { cardSelector } from "../../ui/session.js";

interface BoardNavigationPorts {
    request: BoardRequest;
    open(id: string, attempt: ConversationOpenAttempt): Promise<ConversationTarget>;
    findTrigger(selector: string): HTMLElement | null;
}

export function bindBoardNavigation(layout: NavigationLayout, ports: BoardNavigationPorts) {
    let tools: ((id?: string) => ConversationTools) | undefined;
    const conversation: BoardConversation = {
        bindTools(factory) {
            tools = factory;
        },
        async open(id, origin, restoreFocus) {
            const result = await layout.openConversation(
                {
                    openCard: (attempt) => ports.open(id, attempt),
                    findCardTrigger: () =>
                        ports.findTrigger(`${cardSelector(id)} [data-action="open-conversation"]`),
                },
                origin,
                { tools: tools?.(id), ...(restoreFocus && { restoreFocus }) },
            );
            if (result === "unavailable") throw new Error("当前 Codex 窗口未提供会话区域。");
            return result === "opened";
        },
        close: layout.closeConversation,
    };
    return {
        request: ports.request,
        conversation,
        async showDraft({
            watch,
            navigate,
            origin,
        }: {
            watch(): () => void;
            navigate?(): Promise<void>;
            origin?: HTMLElement | undefined;
        }) {
            let release: (() => void) | undefined;
            const result = await layout.openConversation(
                async () => {
                    release = watch();
                    return navigate?.();
                },
                origin ?? ports.findTrigger("#new-session") ?? undefined,
                { draft: "new", tools: tools?.(), closed: () => release?.() },
            );
            if (result === "unavailable") throw new Error("当前 Codex 窗口未提供会话区域。");
            return result === "opened";
        },
    };
}
