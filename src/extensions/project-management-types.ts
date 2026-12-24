import type { ProjectRouteAlias } from "./project-identity.js";

export type { NativeProjectRegistryRequest } from "./desktop/main.js";

export interface ProjectValue {
    id: string;
    name: string;
    roots: string[];
}

export interface NativeProjectValue extends ProjectValue {
    hostId: string;
}

export interface NativeProjectRegistry {
    entries: NativeProjectValue[];
    canCreate: boolean;
    canEdit: boolean;
    canRemove: boolean;
}

export type NativeProjectCapabilities = Omit<NativeProjectRegistry, "entries">;

export interface NativeProjectCatalog {
    entries: NativeProjectValue[];
    capabilities: Map<string, NativeProjectCapabilities>;
}

export const projectWriteActions = ["create", "rename", "changeDirectory", "remove"] as const;
export const projectActions = [...projectWriteActions, "link", "continue"] as const;
export type ProjectWriteAction = (typeof projectWriteActions)[number];
export type ProjectAction = (typeof projectActions)[number];

export interface ProjectSubmission {
    action: ProjectAction;
    operationId: string;
    hostId?: string;
    projectId?: string;
    revision?: string;
    name?: string;
    path?: string;
    nativeId?: string;
    token?: string;
}

export interface ProjectOperationResult {
    state: "applied" | "pending" | "conflict";
    message?: string;
    projectId?: string;
}

export interface ManagedProject {
    id: string;
    hostId: string;
    name: string;
    roots: string[];
    revision: string;
    actions: Exclude<ProjectAction, "create">[];
    native: "linked" | "unlinked" | "ambiguous" | "pending";
    candidates?: Array<{ id: string; name: string; path: string; roots?: string[] }>;
    message?: string;
    operationId?: string;
}

export interface ManagedProjects {
    enabled: boolean;
    hosts: Array<{ id: string; label: string; canCreate: boolean; reason?: string }>;
    items: ManagedProject[];
}

export interface ProjectRemovalPreview {
    token: string;
    active: number | null;
    archived: number | null;
}

export interface ProjectBinding {
    key: string;
    native: NativeProjectValue;
    target: ProjectValue;
}

export type ProjectChange = Pick<ProjectValue, "name" | "roots">;

export interface ProjectIntent {
    id: string;
    action: Exclude<ProjectAction, "continue"> | "mirror";
    hostId: string;
    key: string;
    nativeBefore: NativeProjectValue | null;
    targetBefore: ProjectValue | null;
    targetId?: string;
    after: ProjectChange | null;
    nativeAfter?: NativeProjectValue | null;
    targetAfter?: ProjectValue | null;
    nativeAttempted?: boolean;
    done?: ProjectOperationResult;
}

export interface ProjectJournal {
    revision: number;
    bindings: ProjectBinding[];
    intents: ProjectIntent[];
    aliases?: ProjectRouteAlias[];
}
