export function boundLegacyHost(hosts: Readonly<Record<string, string>>, source: unknown) {
    return typeof source === "string" && Object.hasOwn(hosts, source) ? hosts[source] : undefined;
}

export function nonNegativeInteger(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function finiteNumber(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}
