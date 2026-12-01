export const defaultColumnSort = { field: "updated_at", direction: "desc", version: 0 } as const;
export const sortDirections = ["asc", "desc"] as const;

export interface SortPreference {
    field: typeof defaultColumnSort.field;
    direction: (typeof sortDirections)[number];
    version: number;
}

export function supportsColumnSort(field: unknown, direction: unknown) {
    return field === defaultColumnSort.field && sortDirections.some((value) => value === direction);
}

export function nextColumnSort(requested: SortPreference, current: SortPreference | undefined) {
    if (requested.version !== (current?.version ?? defaultColumnSort.version))
        throw new Error("排序已变更，请刷新");
    return {
        field: requested.field,
        direction: requested.direction,
        version: requested.version + 1,
    };
}
