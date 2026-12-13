/// <reference lib="dom" />

export interface SidebarTaskSurface {
    readonly container: HTMLElement;
    watchEnhancer(listener: (active: boolean) => void): () => void;
    setNativeSectionsHidden(hidden: boolean): void;
}

export type MountSidebarTaskView = (surface: SidebarTaskSurface) => () => void;
