import { cloudProjectKey } from "../../extensions/cloud-directory.js";

export const cloudProjectFilter = (id: string) => `project:${cloudProjectKey(id)}`;

export function isCloudProjectFilter(value: string) {
    return value.startsWith('project:["chatgpt",');
}
