/// <reference lib="dom" />

export interface SidebarTaskSurface {
    readonly container: HTMLElement;
    setNativeSectionsHidden(hidden: boolean): void;
}

export type MountSidebarTaskView = (surface: SidebarTaskSurface) => () => void;
