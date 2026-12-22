import assert from "node:assert/strict";
import test from "node:test";
import { boardLab, historicalThread, page, remote, unclassified } from "./board.mjs";

const disabled = "thread/realtime/list requires experimentalApi capability";
const unsupported = {
    ...page([]),
    coverage: "unsupported",
    snapshotEnd: 0,
    projectedThroughItemIndex: 0,
};

function list(rows, archived, included) {
    if (archived) return page([]);
    return page(included ? rows.filter((row) => included.includes(row.id)) : rows);
}

function setup(threads, failure) {
    const visible = new Set();
    const { service, desktop, calls, indexResults } = boardLab({
        hosts: [...threads.keys()],
        rpc(method, { archived, includedThreadIds, threadId }, host) {
            const rows = threads.get(host);
            if (method === "thread/list") return list(rows, archived, includedThreadIds);
            if (method === "thread/loaded/list") return page([]);
            const thread = rows.find((t) => t.id === threadId);
            assert.ok(thread);
            if (method === "thread/read") return { thread };
            if (method === "thread/turns/list") {
                if (!visible.has(thread)) return page([]);
                return page([
                    {
                        id: `turn-${threadId}`,
                        status: "completed",
                        itemsView: "summary",
                        items: [{ type: "userMessage", id: `input-${threadId}` }],
                    },
                ]);
            }
            assert.equal(method, "thread/realtime/list");
            const result = failure(thread, host);
            if (result) return result;
            visible.add(thread);
            return { ...page([]), coverage: "ready", snapshotEnd: 4, projectedThroughItemIndex: 4 };
        },
    });
    return { service, desktop, indexResults, verify: verifier(service, calls) };
}

function verifier(service, calls) {
    return (host, thread, repairs, unresolved = false) => {
        const view = service.snapshot();
        const matches = (row) => row.hostId === host && row.threadId === thread.id;
        const managed = view.sessions.filter(matches);
        assert.equal(view.recoveringSessions.some(matches), false);
        if (unresolved) {
            unclassified(view, thread.id, host);
        } else {
            assert.deepEqual(
                managed.map((c) => c.state),
                ["review"],
                thread.id,
            );
            assert.ok(managed[0].canDefer && managed[0].canArchive);
            assert.equal(managed[0].archiveTurnId, `turn-${thread.id}`);
        }
        assert.equal(
            calls.filter(
                (c) => c.method === "thread/realtime/list" && c.host === host && c.id === thread.id,
            ).length,
            repairs,
            thread.id,
        );
    };
}

for (const positions of [[1], [14], [27], [], [1, 7, 14, 25, 27]]) {
    test(`27 historical sessions with unsupported coverage at ${positions.join(",") || "none"}`, async () => {
        const rows = Array.from({ length: 27 }, (_, i) => historicalThread(i + 1));
        const forks = new Set(positions.map((n) => rows[n - 1]));
        for (const fork of forks) fork.forkedFromId = historicalThread(99).id;
        const { service, verify, indexResults } = setup(
            new Map([["local", rows]]),
            (thread) => forks.has(thread) && unsupported,
        );
        await service.refresh();
        await service.reconcile(true);
        function check() {
            const view = service.snapshot();
            assert.equal(view.scanningSessions?.length ?? 0, 0);
            assert.equal(view.sessions.length, 27);
            assert.equal(view.sessions.filter((c) => c.state === null).length, forks.size);
            assert.deepEqual(view.recoveringSessions, []);
            assert.deepEqual(
                indexResults.toSorted(),
                rows.map((row) => (forks.has(row) ? "threadUnsupported" : "ready")).sort(),
            );
            for (const row of rows) verify("local", row, 1, forks.has(row));
        }
        check();
        await service.refresh();
        await service.request("/api/refresh", {});
        check();
    });
}

for (const [code, message] of [
    [-32601, "Method not found"],
    [-32600, disabled],
]) {
    test(`only the affected connection stops projection on ${code} until reconnect`, async () => {
        const rows = [historicalThread(1), historicalThread(2)];
        const peer = historicalThread(1);
        let unavailable = true;
        const { service, desktop, verify, indexResults } = setup(
            new Map([
                ["local", rows],
                [remote, [peer]],
            ]),
            (_, host) => {
                if (host === "local" && unavailable)
                    throw Object.assign(new Error(message), { code });
            },
        );
        await service.refresh();
        await service.request("/api/refresh", {});
        const reason = code === -32601 ? "unsupported" : "disabled";
        assert.deepEqual(indexResults.toSorted(), [reason, "ready"].sort());
        verify("local", rows[0], 1, true);
        verify("local", rows[1], 0, true);
        verify(remote, peer, 1);
        unavailable = false;
        for (const state of ["disconnected", "connected"])
            desktop.receive({
                type: "codex-app-server-connection-changed",
                hostId: "local",
                state,
            });
        await service.refresh();
        assert.deepEqual(indexResults.slice(2), ["ready", "ready"]);
        verify("local", rows[0], 2);
        verify("local", rows[1], 1);
        verify(remote, peer, 1);
    });
}

for (const code of [-32600, -32602, 401, 403]) {
    test(`an individual rejection ${code} does not disable a peer`, async () => {
        const rows = [historicalThread(1), historicalThread(2)];
        const { service, verify, indexResults } = setup(new Map([["local", rows]]), (thread) => {
            if (thread === rows[0]) throw Object.assign(new Error("private detail"), { code });
        });
        await service.refresh();
        await service.request("/api/refresh", {});
        verify("local", rows[1], 1);
        verify("local", rows[0], 1, true);
        assert.deepEqual(indexResults.toSorted(), ["ready", "rejected"]);
        assert.doesNotMatch(JSON.stringify(service.snapshot()), /private detail/);
    });
}
