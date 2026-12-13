import type { DesktopConnection } from "../../../../extensions/desktop/connection.js";
import {
    createCloudBoard as assemble,
    type CloudBoardPorts as BoardPorts,
} from "../cloud-board.js";

export { type CloudBoard, withCloudBoard } from "../cloud-board.js";
export type CloudBoardPorts = Omit<
    BoardPorts,
    "readClientDirectory" | "readDirectory" | "readProjects" | "readCatalogue"
> & { watch?: string };
export function createCloudBoard(desktop: DesktopConnection, ports: CloudBoardPorts) {
    return assemble(desktop, {
        ...ports,
        readClientDirectory: (owner) =>
            desktop.cloud(
                {
                    action: "client-directory",
                    batch: true,
                    ...(ports.watch && { watch: ports.watch }),
                },
                owner,
            ),
    });
}
export type { CloudCatalogueSnapshot } from "../cloud-catalog-store.js";
export type { PendingCloudWrite } from "../cloud-write-journal.js";
