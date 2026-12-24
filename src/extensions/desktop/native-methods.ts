import type { ThreadId } from "./identity.js";

export const pageMethods = [
    "thread/list",
    "thread/loaded/list",
    "thread/turns/list",
    "thread/timeline/list",
    "project/list",
] as const;
export type PageMethod = (typeof pageMethods)[number];

export const projectWriteProbes = {
    create: { method: "project/create", field: "name" },
    rename: { method: "project/update", field: "projectId" },
    changeDirectory: { method: "project/update", field: "projectId" },
    remove: { method: "project/delete", field: "projectId" },
} as const;
export type ProjectWriteProbe = (typeof projectWriteProbes)[keyof typeof projectWriteProbes];

const threadUpdate = "thread/metadata/update";
export type ThreadWriteFields = {
    [threadUpdate]: { threadId: ThreadId; projectId: string };
};

export const nativeMethods = [
    ...pageMethods,
    ...new Set(Object.values(projectWriteProbes).map(({ method }) => method)),
    threadUpdate,
    "project/read",
    "thread/read",
    "thread/realtime/list",
    "fs/readDirectory",
    "fs/getMetadata",
    "fs/readFile",
    "fs/writeFile",
    "fs/remove",
    "fs/watch",
    "fs/unwatch",
    "command/exec",
] as const;
export type NativeMethod = (typeof nativeMethods)[number];
