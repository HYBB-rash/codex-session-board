import { createCloudHost } from "../cloud-host.js";
import { boardStorageChannels, boardStorageForWindow } from "../storage.js";

export function createBoardAuthority(
    directory: string,
    surface: "desktop" | "official",
    events?: { confirmation(revision: number): void; recordsChanged(): void },
) {
    const storage = boardStorageChannels(directory, surface, events?.recordsChanged);
    const { records, ...cloud } = createCloudHost(
        directory,
        (account) => storage.get("codex-enhancer:board-config")?.(account),
        events?.confirmation,
        (scope, rows) => storage.get("codex-enhancer:cloud-board-records")?.([scope, rows]),
        (scope) => storage.get("codex-enhancer:cloud-board-records")?.(scope),
    );
    return { storage: boardStorageForWindow(storage, records), cloud };
}
