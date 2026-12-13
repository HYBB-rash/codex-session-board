import type { BoardRequest } from "./controller";
import { sessionVisitKey } from "./session";
import type { groupSessionColumns } from "./sorting";

export function createReplySortScope(request: BoardRequest) {
    const client = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    let accepted: { account: string; visits: string } | undefined;
    let sentAt = 0;
    let pending = false;

    return (
        accountScope: string | undefined,
        columns: ReturnType<typeof groupSessionColumns>["columns"],
    ) => {
        if (!accountScope || pending) return;
        const rows = columns.flatMap((column) =>
            column.preference.field === "recent_reply_at" ? column.sessions : [],
        );
        const visits = JSON.stringify(rows.map(sessionVisitKey).sort());
        const sameAccount = accepted?.account === accountScope;
        if (rows.length === 0 && !sameAccount) return;
        if (
            sameAccount &&
            visits === accepted?.visits &&
            (rows.length === 0 || Date.now() - sentAt < 20000)
        )
            return;
        const ids = JSON.stringify(rows.map(({ id }) => id).sort());
        pending = true;
        void request("/api/reply-sort-scope", { accountScope, client, ids })
            .then((receipt) => {
                if ((receipt as { ok?: boolean } | undefined)?.ok !== true) return;
                accepted = { account: accountScope, visits };
                sentAt = Date.now();
            })
            .catch(() => undefined)
            .finally(() => {
                pending = false;
            });
    };
}
