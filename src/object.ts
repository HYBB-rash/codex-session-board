export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

type RecordFields<Key extends string> = Record<string, unknown> & Partial<Record<Key, unknown>>;

export function object<Key extends string = never>(value: unknown): RecordFields<Key> | null {
    return isRecord(value) ? (value as RecordFields<Key>) : null;
}

export function sameJsonValue(left: unknown, right: unknown): boolean {
    if (Object.is(left, right)) return true;
    if (Array.isArray(left) && Array.isArray(right))
        return (
            left.length === right.length &&
            left.every((value, index) => sameJsonValue(value, right[index]))
        );
    if (!isRecord(left) || !isRecord(right)) return false;
    const keys = Object.keys(left);
    return (
        keys.length === Object.keys(right).length &&
        keys.every((key) => Object.hasOwn(right, key) && sameJsonValue(left[key], right[key]))
    );
}
