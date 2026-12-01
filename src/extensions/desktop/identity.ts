declare const hostBrand: unique symbol;
declare const threadBrand: unique symbol;

export type HostId = string & { readonly [hostBrand]: true };
export type ThreadId = string & { readonly [threadBrand]: true };
export const localHostId = "local" as HostId;
export const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;

export interface DesktopAccount {
    accountId: string;
    userId: string;
}

export function hostId(value: string): HostId | null {
    return value === "local" || /^remote-(ssh|wsl|control)[-:]/.test(value)
        ? (value as HostId)
        : null;
}

export function isRemoteControl(host: HostId): boolean {
    return /^remote-control[-:]/.test(host);
}

export function isSshHost(host: HostId): boolean {
    return /^remote-ssh[-:]/.test(host);
}

export function isUuid(value: unknown): value is string {
    return typeof value === "string" && uuidPattern.test(value);
}

export function isThreadId(value: unknown): value is ThreadId {
    return isUuid(value);
}

export function accountKey({ accountId, userId }: DesktopAccount) {
    return JSON.stringify([accountId, userId]);
}

export function encodeCardId(host: string, thread: string): string {
    return host === "local" ? thread : JSON.stringify([host, thread]);
}
