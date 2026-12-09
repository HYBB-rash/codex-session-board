import { cloudProjectKey } from "../../extensions/cloud-directory.js";

export const cloudDefaultProject = "cloud-default";
export const cloudProjectFilter = (id: string) => `project:${cloudProjectKey(id)}`;

export function isCloudProjectFilter(value: string) {
    return value === cloudDefaultProject || value.startsWith('project:["chatgpt",');
}
