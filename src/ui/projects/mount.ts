import type { BoardRequest } from "../controller";

export interface ProjectManagerPorts {
    button: HTMLButtonElement;
    request: BoardRequest;
    selectedHost(): string;
    locked(): boolean;
    refreshed(): Promise<void>;
}
