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

export type ConversationOpenResult = "opened" | "unavailable" | NavigationEnd;

export interface ConversationOpenAttempt {
    id: string;
    signal: AbortSignal;
}

export interface ConversationCommands {
    failure?: string | undefined;
    url?: string | undefined;
    archive?: (() => void) | undefined;
    reason?: string | undefined;
}

export type ConversationTools = (
    target: ConversationRouteIdentity,
    update: (commands: ConversationCommands) => void,
) => () => void;

export type OpenConversation = (
    navigate:
        | (() => Promise<void>)
        | {
              openCard(attempt: ConversationOpenAttempt): Promise<ConversationTarget>;
              findCardTrigger?(): HTMLElement | null;
          },
    origin?: HTMLElement,
    options?: {
        tools?: ConversationTools | undefined;
        draft?: "new";
        closed?(): void;
        restoreFocus?(): void;
    },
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
