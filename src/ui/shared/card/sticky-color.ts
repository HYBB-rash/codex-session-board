import type { ObjectDirective } from "vue";
import type { SessionAccess } from "../../session";
import { tryBrowserStorage } from "../browser-storage.js";

const tones = [0, 1, 2, 3, 4, 5] as const;
type Tone = (typeof tones)[number];

export function stickyIdentity(card: SessionAccess) {
    return JSON.stringify([
        card.accountScope,
        card.source,
        card.cloudSource,
        card.hostId,
        card.threadId,
        card.id,
    ]);
}

function colorKey(key: string) {
    let hash = 0;
    for (let i = 0; i < key.length; i++) hash = (Math.imul(hash, 31) + key.charCodeAt(i)) >>> 0;
    return hash;
}

export function stickyTone(button: HTMLElement): Tone {
    return tones[Number(button.getAttribute("data-tone"))] ?? 0;
}

function chooseTone(keys: string[], index: number, assigned: Map<string, Tone>, start: number) {
    const distance = tones.map(() => keys.length);
    keys.forEach((key, i) => {
        const tone = assigned.get(key);
        if (tone !== undefined)
            distance[tone] = Math.min(distance[tone] ?? Infinity, Math.abs(index - i));
    });
    const farthest = Math.max(...distance);
    const choices = tones.filter((tone) => distance[tone] === farthest);
    return choices.find((tone) => tone >= start) ?? choices[0] ?? 0;
}

const paletteKey = "enhancer:sticky-colors:v1";

function loadPalette() {
    const colors = new Map<number, Tone>();
    const entries: unknown = tryBrowserStorage(() =>
        JSON.parse(localStorage.getItem(paletteKey) || "[]"),
    );
    if (Array.isArray(entries)) {
        for (const entry of entries.slice(-256)) {
            if (!Array.isArray(entry)) continue;
            const [key, tone] = entry;
            if (Number.isSafeInteger(key) && tones.includes(tone)) colors.set(key, tone);
        }
    }
    return colors;
}

export function createStickyPalette(remembered = new Map<number, Tone>()) {
    let current = new Map<string, Tone>();
    return (keys: string[], pinned?: { key: string; tone: Tone }) => {
        const next = new Map<string, Tone>();
        const free = new Set<Tone>(tones);
        if (pinned && keys.includes(pinned.key)) {
            next.set(pinned.key, pinned.tone);
            free.delete(pinned.tone);
        }
        for (const key of keys) {
            const tone = current.get(key);
            if (!next.has(key) && tone !== undefined && free.delete(tone)) next.set(key, tone);
        }
        keys.forEach((key, i) => {
            const id = colorKey(key);
            const start = remembered.get(id) ?? id % tones.length;
            const tone = next.get(key) ?? chooseTone(keys, i, next, start);
            next.set(key, tone);
            remembered.delete(id);
            remembered.set(id, tone);
            const oldest = remembered.keys().next().value;
            if (remembered.size > 256 && oldest !== undefined) remembered.delete(oldest);
        });
        current = next;
        return next;
    };
}

function observeColumn(root: HTMLElement) {
    const tracked = new Map<HTMLElement, string>();
    const visible = new Map<HTMLElement, string>();
    const remembered = loadPalette();
    const palette = createStickyPalette(remembered);
    function paint() {
        const rows = [...visible].sort(([a], [b]) =>
            a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
        );
        if (!rows.length) return;
        const lifted = rows.find(([button]) => button.hasAttribute("data-lifted"));
        const pinned = lifted && { key: lifted[1], tone: stickyTone(lifted[0]) };
        const colors = palette(
            rows.map(([, key]) => key),
            pinned,
        );
        tryBrowserStorage(() => localStorage.setItem(paletteKey, JSON.stringify([...remembered])));
        for (const [button, key] of rows) button.setAttribute("data-tone", String(colors.get(key)));
    }
    const observer = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                const button = entry.target as HTMLElement;
                const key = tracked.get(button);
                if (key && entry.isIntersecting && entry.intersectionRatio > 0)
                    visible.set(button, key);
                else visible.delete(button);
            }
            paint();
        },
        { root, threshold: 0.001 },
    );
    return {
        attach(button: HTMLElement, key: string) {
            tracked.set(button, key);
            button.setAttribute(
                "data-tone",
                String(remembered.get(colorKey(key)) ?? colorKey(key) % tones.length),
            );
            if (visible.has(button)) {
                visible.set(button, key);
                paint();
            }
            observer.observe(button);
        },
        remove(button: HTMLElement) {
            tracked.delete(button);
            visible.delete(button);
            observer.unobserve(button);
            if (tracked.size > 0) return;
            observer.disconnect();
            columns.delete(root);
        },
    };
}

const columns = new WeakMap<HTMLElement, ReturnType<typeof observeColumn>>();

function bind(button: HTMLElement, card: SessionAccess) {
    const root = button.closest<HTMLElement>(".cards");
    if (!root) return;
    const column = columns.get(root) ?? observeColumn(root);
    columns.set(root, column);
    column.attach(button, stickyIdentity(card));
}

export const stickyColor: ObjectDirective<HTMLElement, SessionAccess> = {
    mounted(button, { value }) {
        bind(button, value);
    },
    updated(button, { value, oldValue }) {
        if (!oldValue || stickyIdentity(value) !== stickyIdentity(oldValue)) bind(button, value);
    },
    beforeUnmount(button) {
        const root = button.closest<HTMLElement>(".cards");
        if (root) columns.get(root)?.remove(button);
    },
};
