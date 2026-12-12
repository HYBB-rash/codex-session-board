import type { CloudProject } from "../cloud-directory.js";

export interface CloudProjectTargets {
    current: string | null;
    projects: CloudProject[];
    canRemove: boolean;
}
