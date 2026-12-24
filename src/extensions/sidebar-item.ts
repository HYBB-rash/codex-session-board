import { shell } from "../i18n/shell.js";

const board = { id: "session-board", route: "/session-board", icon: "layout-dashboard" };

export function isBoardSidebarItem(item: { id: string; route: string; icon: string | null }) {
    return item.id === board.id && item.route === board.route && item.icon === board.icon;
}

export function boardSidebarItem() {
    const title = shell("board");
    return { ...board, title, page: { title, body: shell("unavailable") } };
}
