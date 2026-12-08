import type { BoardRequest } from "./controller";
import type { groupSessionColumns } from "./sorting";

export function createReplySortScope(request: BoardRequest) {
    const client = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    let accepted: { account: string; ids: string } | undefined;
    let sentAt = 0;
    let pending = false;

    return (
        accountScope: string | undefined,
        columns: ReturnType<typeof groupSessionColumns>["columns"],
    ) => {
        if (!accountScope || pending) return;
        const ids = columns.flatMap((column) =>
            column.preference.field === "recent_reply_at"
                ? column.sessions.filter(({ cloudSource }) => !cloudSource).map(({ id }) => id)
                : [],
        );
        const encoded = JSON.stringify(ids.sort());
        const sameAccount = accepted?.account === accountScope;
        if (ids.length === 0 && !sameAccount) return;
        if (
            sameAccount &&
            encoded === accepted?.ids &&
            (ids.length === 0 || Date.now() - sentAt < 20000)
        )
            return;
        pending = true;
        void request("/api/reply-sort-scope", { accountScope, client, ids: encoded })
            .then((receipt) => {
                if ((receipt as { ok?: boolean } | undefined)?.ok !== true) return;
                accepted = { account: accountScope, ids: encoded };
                sentAt = Date.now();
            })
            .catch(() => undefined)
            .finally(() => {
                pending = false;
            });
    };
}
