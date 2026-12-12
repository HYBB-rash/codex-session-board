export const composerContractVersion = 1;

export interface ComposerDocument {
    type: string;
    attrs?: {
        fsPath?: unknown;
        path?: unknown;
        label?: unknown;
        name?: unknown;
        promptLinkLabel?: unknown;
    };
    content?: ComposerDocument[];
}

export interface ComposerAttachment {
    id?: string;
    name: string;
    kind: "image" | "file";
    mime?: string;
    dataBase64?: string;
    path?: string;
}

const maxBytes = 24 * 1024 * 1024;
export const composerAttachmentLimit = { bytes: maxBytes, base64: Math.ceil(maxBytes / 3) * 4 };

export interface GranularApproval {
    granular: {
        sandbox_approval: boolean;
        rules: boolean;
        skill_approval: boolean;
        request_permissions: boolean;
        mcp_elicitations: boolean;
    };
}

export function isGranularApproval(value: unknown): value is GranularApproval {
    if (
        !value ||
        typeof value !== "object" ||
        !("granular" in value) ||
        Object.keys(value).length !== 1
    )
        return false;
    const policy = value.granular;
    const flags = [
        "sandbox_approval",
        "rules",
        "skill_approval",
        "request_permissions",
        "mcp_elicitations",
    ] as const satisfies readonly (keyof GranularApproval["granular"])[];
    return (
        !!policy &&
        typeof policy === "object" &&
        Object.keys(policy).length === flags.length &&
        flags.every(
            (key) => Object.hasOwn(policy, key) && typeof Reflect.get(policy, key) === "boolean",
        )
    );
}

export interface ComposerSettings {
    model: string | null;
    serviceTier?: string | null;
    effort: string | null;
    explicitEffort?: boolean;
    mode: "default" | "plan";
    permission: {
        mode: string;
        profileId?: string | null;
        useOverride?: boolean;
        approvalPolicy?: string | GranularApproval | null;
    };
    worktree: {
        startingState:
            | { type: "working-tree" }
            | { type: "branch"; branchName: string; remoteRef?: string };
        environmentConfigPath: string | null;
    } | null;
}

export interface ComposerDraft {
    source?: { contractVersion: number; rendererSha256: string };
    hostId: string;
    cwd: string | null;
    text: string;
    persisted: string;
    document: ComposerDocument;
    attachments: ComposerAttachment[];
    settings: ComposerSettings;
}

export interface ComposerSubmission {
    readonly requestId: string;
    readonly draft: ComposerDraft;
}

export type ComposerSessionStatus =
    | { kind: "opening" | "ready" | "saving" | "released" }
    | { kind: "failed"; reason: string };

export interface ComposerSession {
    open(): Promise<"ready" | "registration">;
    status(): Promise<ComposerSessionStatus>;
    readDraft(): Promise<ComposerDraft>;
    restoreDraft(expected: ComposerDraft, draft: ComposerDraft): Promise<void>;
    release(): void;
}

export interface ComposerClaim {
    readonly id: string;
    start(): Promise<unknown>;
    submit(submission: ComposerSubmission): Promise<void>;
    saved(): void;
}

export interface ComposerAccess {
    claim(claim: ComposerClaim): ComposerSession;
    stop(): void;
}
