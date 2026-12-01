import type { ExtensionApi } from "../runtime/api.js";
import { boardSidebarItem } from "./sidebar-item.js";

function setup(api: ExtensionApi): void {
    api.ui.registerSidebarItem(boardSidebarItem());
    api.log("session-board-loaded", { id: "session-board" });
}

export = {
    id: "session-board",
    setup,
};
