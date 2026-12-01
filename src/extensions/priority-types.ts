export const priorityLevels = ["high", "medium", "low"] as const;

export type Priority = (typeof priorityLevels)[number] | null;

export interface PriorityRevision {
    storeId: string;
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

export function isPriority(value: unknown): value is Priority {
    return value === null || priorityLevels.some((level) => level === value);
}
