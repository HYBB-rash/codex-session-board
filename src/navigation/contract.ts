export interface ConversationIdentity {
    hostId: string;
    threadId: string;
}

export type ConversationRouteIdentity = ConversationIdentity | { cloud: true; threadId: string };

export type LocalConversationTarget = ConversationIdentity & { accountId: string; userId: string };

export type ConversationTarget =
    | LocalConversationTarget
    | {
          cloud: true;
          threadId: string;
          projectId: string | null;
          accountId: string;
          userId: string;
      };

export type NavigationPage =
    | {
          kind: "conversation";
          conversation: ConversationRouteIdentity;
      }
    | { kind: "draft" | "other" | "unavailable" };

export type NavigationChange = {
    page: NavigationPage;
    reason: "initial" | "requested" | "draft-submitted" | "archive-fallback" | "native-navigation";
};

export type NavigationEnd = "closed" | "target-changed";
export type NavigationEvent = NavigationChange | { end: NavigationEnd };

export interface NavigationObservation {
    current(): NavigationPage;
    subscribe(listener: (event: NavigationEvent) => void): () => void;
}

export interface Navigation extends NavigationObservation {
    open(target: LocalConversationTarget): Promise<"opened" | "unavailable" | NavigationEnd>;
    status(target: ConversationRouteIdentity): "current" | "target-changed" | "unavailable";
    protectArchive(target: ConversationRouteIdentity): () => void;
}

export type ConversationOpenResult = "opened" | "registration" | "unavailable" | NavigationEnd;

export interface ConversationOpenAttempt {
    id: string;
    signal: AbortSignal;
}

export type OpenConversation = (
    navigate:
        | (() => Promise<unknown>)
        | {
              openCard(attempt: ConversationOpenAttempt): Promise<ConversationTarget>;
              findCardTrigger?(): HTMLElement | null;
          },
    origin?: HTMLElement,
    options?: { draft?: "new" | "todo"; closed?(): void; restoreFocus?(): void },
) => Promise<ConversationOpenResult>;

export interface NavigationLayout {
    readonly signal: AbortSignal;
    readonly navigation: Navigation;
    openConversation: OpenConversation;
    closeConversation(): void;
    setConversationExpanded(expanded: boolean): boolean;
    close(): void;
    collapse?: () => void;
}
