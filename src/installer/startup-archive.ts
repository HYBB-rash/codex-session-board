import { patchEntries, readEntry, sha256File, withArchive } from "./asar.js";
import { SENTINEL } from "./constants.js";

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
