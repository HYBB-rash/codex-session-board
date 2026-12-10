export const priorityLevels = ["high", "medium", "low"] as const;

export type Priority = (typeof priorityLevels)[number] | null;

export interface PriorityRevision {
    editScope: string;
    recordKey: string;
    version: number;
}

export interface PriorityFields {
    priority?: Exclude<Priority, null> | undefined;
    priorityRevision?: PriorityRevision | undefined;
}

export interface PriorityEdit extends PriorityRevision {
    kind: "todo" | "session";
    hostId: string;
    id: string;
    accountScope: string;
    value: Priority;
    operation: string;
}

export interface CloudPriorityEdit extends PriorityRevision {
    kind: "cloud";
    id: string;
    accountScope: string;
    value: Priority;
    operation: string;
}

export type BoardPriorityEdit =
    | Omit<PriorityEdit, "accountScope">
    | Omit<CloudPriorityEdit, "accountScope">;

export function isPriority(value: unknown): value is Priority {
    return value === null || priorityLevels.some((level) => level === value);
}
