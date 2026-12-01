import type { BoardRequest } from "../../controller";
import { type BoardPageOptions, mountBoardPage } from "../../mount";

export function startBoard(
    transport: BoardRequest,
    options: Pick<BoardPageOptions, "install" | "canHideInProgress" | "entry"> = {},
): void {
    const unmount = mountBoardPage(document.body, transport, options);
    window.addEventListener(
        "pagehide",
        () => {
            unmount();
            options.install?.dispose();
        },
        { once: true },
    );
}
