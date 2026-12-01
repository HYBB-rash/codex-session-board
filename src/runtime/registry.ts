import type { SidebarItemInput } from "./api.js";

export type { SidebarPageContent } from "./api.js";

export interface SidebarItemRegistration extends Omit<SidebarItemInput, "icon"> {
    icon: string | null;
}

export interface OwnedSidebarItem extends SidebarItemRegistration {
    extensionId: string;
}

export interface UiState {
    items: SidebarItemRegistration[];
    autoOpen: boolean;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, label: string): string {
    if (typeof value !== "string" || value.length === 0) {
        throw new Error(`sidebar item ${label} must be a non-empty string`);
    }
    return value;
}

export function sidebarItem(value: unknown): SidebarItemRegistration {
    if (!isRecord(value)) throw new Error("sidebar item must be an object");
    const { id: rawId, title: rawTitle, route: rawRoute, icon, page } = value;
    const id = requiredString(rawId, "id");
    if (!ID_PATTERN.test(id)) throw new Error(`sidebar item id is invalid: ${id}`);
    const title = requiredString(rawTitle, "title");
    const route = requiredString(rawRoute, "route");
    if (!route.startsWith("/") || route.startsWith("//") || /\s/.test(route)) {
        throw new Error(`sidebar item route is invalid: ${route}`);
    }
    if (icon !== undefined && typeof icon !== "string") {
        throw new Error("sidebar item icon must be a string");
    }
    if (!isRecord(page)) throw new Error("sidebar item page must be an object");
    const { title: pageTitle, body } = page;
    return {
        id,
        title,
        route,
        icon: icon ?? null,
        page: {
            title: requiredString(pageTitle, "title"),
            body: requiredString(body, "body"),
        },
    };
}

export function parseUiPayload(value: unknown): UiState {
    const { items, autoOpen } = isRecord(value) ? value : {};
    if (!Array.isArray(items)) throw new Error("ui state is incomplete");
    return { items: items.map(sidebarItem), autoOpen: autoOpen === true };
}

export type SidebarRegistry = ReturnType<typeof createSidebarRegistry>;

export function createSidebarRegistry(publish?: () => void) {
    const items = new Map<string, OwnedSidebarItem>();

    function register(extensionId: string, value: unknown): () => void {
        const item = sidebarItem(value);
        if (items.has(item.id)) {
            throw new Error(`sidebar item id already registered: ${item.id}`);
        }
        items.set(item.id, { ...item, extensionId });
        publish?.();
        return () => {
            const current = items.get(item.id);
            if (current?.extensionId === extensionId) items.delete(item.id);
            publish?.();
        };
    }

    return { register, list: () => [...items.values()] };
}
