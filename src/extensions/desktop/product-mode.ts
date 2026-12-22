export const productModeAttribute = "data-codex-enhancer-product-mode";

export type ProductMode = "work" | "codex";
export type WindowMode = { native: ProductMode; enhancer: boolean };
export interface WindowModeSelection {
    current?: WindowMode;
}

export function readProductMode(value: unknown): ProductMode | undefined {
    return value === "work" || value === "codex" ? value : undefined;
}

export function observeProductMode(
    current: WindowMode | undefined,
    native: ProductMode,
    canLeave = true,
): WindowMode {
    if (current?.native === native) return current;
    return { native, enhancer: !!current?.enhancer && !canLeave };
}

export function selectMode(
    current: WindowMode,
    target: ProductMode | "enhancer",
    allowed: boolean,
): WindowMode {
    if (!allowed || (target !== "enhancer" && target !== current.native)) return current;
    const enhancer = target === "enhancer";
    return current.enhancer === enhancer ? current : { native: current.native, enhancer };
}
