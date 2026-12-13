import { lookup, patchEntries, readEntry, sha256File, withArchive } from "./asar.js";
import { PATCH_VERSION, SENTINEL } from "./constants.js";

export function hasStartupLoader(file: string, entry: string): boolean {
    return withArchive(file, (archive) => readEntry(archive, entry).includes(SENTINEL));
}

export function patchStartupArchive(
    archive: string,
    entry: string,
    loader: Buffer,
    originalHash: string,
): Buffer {
    if (sha256File(archive) !== originalHash) throw new Error("startup archive checksum changed");
    if (hasRetiredRenderer(archive))
        throw new Error("restore the stock renderer before installing a loader");
    if (!loader.includes(SENTINEL)) throw new Error("loader sentinel is missing");
    const [startup] = patchEntries(archive, [
        [
            entry,
            (current) => {
                if (current.includes(SENTINEL))
                    throw new Error("startup archive already contains a loader");
                return Buffer.concat([loader, current]);
            },
        ],
    ]);
    if (!startup) throw new Error("startup loader was not installed");
    return startup;
}

export function hasRetiredRenderer(file: string): boolean {
    return withArchive(file, (archive) => {
        if (lookup(archive.header, "codex-enhancer-todo")) return true;
        const legacyBoot = "webview/assets/348410.74c471ad5c.js";
        return (
            !!lookup(archive.header, legacyBoot) &&
            readEntry(archive, legacyBoot).includes("__codexEnhancerTodoNative")
        );
    });
}

export function requiresLoaderUpgrade(file: string, version: string) {
    return version !== PATCH_VERSION || hasRetiredRenderer(file);
}
