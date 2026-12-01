declare const hostBrand: unique symbol;
declare const threadBrand: unique symbol;

export type HostId = string & { readonly [hostBrand]: true };
export type ThreadId = string & { readonly [threadBrand]: true };
export const localHostId = "local" as HostId;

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

export function isThreadId(value: unknown): value is ThreadId {
    return (
        typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
    );
}

export function accountKey({ accountId, userId }: DesktopAccount) {
    return JSON.stringify([accountId, userId]);
}

export function encodeCardId(host: string, thread: string): string {
    return host === "local" ? thread : JSON.stringify([host, thread]);
}
