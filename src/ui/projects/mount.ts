import { createApp } from "vue";
import type { BoardRequest } from "../controller";
import ProjectManager from "./ProjectManager.vue";

export interface ProjectManagerPorts {
    button: HTMLButtonElement;
    request: BoardRequest;
    selectedHost(): string;
    locked(): boolean;
    refreshed(): Promise<void>;
}

export function mountProjectManager(slot: HTMLElement, ports: ProjectManagerPorts) {
    const component = createApp(ProjectManager, { ports });
    component.mount(slot);
    return { unmount: () => component.unmount() };
}
