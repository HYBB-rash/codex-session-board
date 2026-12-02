export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

type RecordFields<Key extends string> = Record<string, unknown> & Partial<Record<Key, unknown>>;

export function object<Key extends string = never>(value: unknown): RecordFields<Key> | null {
    return isRecord(value) ? (value as RecordFields<Key>) : null;
}
