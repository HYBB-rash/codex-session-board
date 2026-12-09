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

export const cloudCardPrefix = '["chatgpt",';
export function encodeCloudCardId(scope: string, thread: string) {
    return JSON.stringify(["chatgpt", scope, thread]);
}

export function cloudThreadId(scope: string, key: string): ThreadId | undefined {
    if (!key.startsWith(cloudCardPrefix)) return;
    try {
        const value: unknown = JSON.parse(key);
        if (!Array.isArray(value)) return;
        const [, , id] = value;
        return isThreadId(id) && encodeCloudCardId(scope, id) === key ? id : undefined;
    } catch {
        return undefined;
    }
}
