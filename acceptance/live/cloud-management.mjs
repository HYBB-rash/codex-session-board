import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createDesktopConnection } from "../../dist/extensions/desktop/connection.js";
import { accountKey, cloudThreadId } from "../../dist/extensions/desktop/identity.js";
import { desktopWorldSource } from "../../dist/extensions/desktop/world-source.js";
import { evaluate, withOfficialAttachment } from "../../dist/installer/official/attach.js";
import { probeOfficial } from "../../dist/installer/official/launch.js";
import { createBoardAuthority } from "../../dist/runtime/board/authority/ports/host.js";
import { createCloudBoard } from "../../dist/runtime/board/authority/ports/window.js";
import {
    cloudWorkspaceScope,
    saveCloudWorkspace,
} from "../../dist/runtime/board/authority/storage.js";

async function observe(script) {
    const entry = document.querySelector('script[type=module][src*="/assets/348410."]');
    const loader = (await import(entry.src)).__webpack_require__;
    const binding = loader("iDH4");
    const cache = (binding.lv ?? binding.l)().scope.queryClient.getQueryCache();
    const fetches = { directory: 0, detail: 0, features: 0, other: 0 };
    const stop = cache.subscribe(({ query, action }) => {
        const name = query?.queryKey?.[0];
        if (action?.type !== "fetch" || !name?.startsWith?.("chatgpt-")) return;
        if (
            [
                "chatgpt-conversations",
                "chatgpt-archived-conversations",
                "chatgpt-projects",
                "chatgpt-project-conversations",
            ].includes(name)
        )
            fetches.directory++;
        else if (["chatgpt-conversation", "chatgpt-thread-read"].includes(name)) fetches.detail++;
        else if (name === "chatgpt-conversation-details") fetches.features++;
        else fetches.other++;
    });
    try {
        const result = await script();
        await new Promise((resolve) => setTimeout(resolve, 250));
        return { result, fetches };
    } finally {
        stop();
    }
}
function coverage(view, scope) {
    const active = view.sessions;
    const recovering = view.recoveringSessions;
    const all = [...active, ...recovering];
    const keys = new Set(
        all.filter((row) => cloudThreadId(scope, row.id) === row.threadId).map((row) => row.id),
    );
    assert.equal(keys.size, all.length);
    const count = (predicate) => active.filter(predicate).length;
    return {
        discovered: all.length,
        canonical: keys.size,
        chat: count((row) => row.cloudSource === "chat"),
        work: count((row) => row.cloudSource === "work"),
        managed: count(
            (row) => row.cloudManaged && !row.readOnly && row.priorityRevision && row.canDefer,
        ),
        execution: count((row) => row.cloudExecution),
        open: count((row) => row.canOpen),
        rename: count((row) => row.canRename),
        archive: count((row) => row.canArchive),
        restore: view.archivedSessions.filter((row) => row.canRestore).length,
        recovery: recovering.length,
        reasons: [...new Set(recovering.map((row) => row.reason))],
        issues: view.cloudIssues?.length,
    };
}
async function measure({ connection }) {
    const { accountId, userId } = await evaluate(
        connection,
        desktopWorldSource({ kind: "context" }),
    );
    const account = { accountId, userId };
    const scope = cloudWorkspaceScope(accountKey(account));
    const root = mkdtempSync(join(tmpdir(), "passive-cloud-view-"));
    const fetches = [];
    const idle = [];
    let reads = 0;
    async function execute(script) {
        const result = await evaluate(connection, `(${observe.toString()})(()=>(${script}))`);
        fetches.push(result.fetches);
        idle.push((await evaluate(connection, `(${observe.toString()})(()=>null)`)).fetches);
        return result.result;
    }
    function open() {
        const { cloud, storage } = createBoardAuthority(root, "official");
        const records = storage.get("codex-enhancer:cloud-board-records");
        const doc = {};
        const desktop = createDesktopConnection({
            bootstrap: () => null,
            async send() {
                assert.fail();
            },
            async sidebar(command) {
                assert.equal(command.kind, "cloud");
                assert.equal(command.action, "client-directory");
                reads++;
                return cloud.desktop(command, execute, doc);
            },
        });
        return createCloudBoard(desktop, {
            owner: () => ({ ...account, accountScope: scope }),
            load: (input) => records(async () => account, input, undefined, doc),
            save: async () => assert.fail("unexpected edit"),
        });
    }
    try {
        saveCloudWorkspace(root, scope, true);
        const base = {
            accountScope: scope,
            sessions: [],
            archivedSessions: [],
            states: {
                review: "Review",
                in_progress: "Running",
                blocked: "Blocked",
                deferred: "Deferred",
            },
        };
        const board = open();
        const snapshot = async (current) =>
            coverage(await current.snapshot(base, true, true), scope);
        const first = await snapshot(board);
        await board.observeInBackground();
        const repeated = await snapshot(board);
        const reopened = await snapshot(open());
        console.log(
            JSON.stringify({
                observedAt: new Date().toISOString(),
                first,
                repeated,
                reopened,
                reads,
                fetches,
                idle,
            }),
        );
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}
const directory = join(
    process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"),
    "codex-enhancer/official/state/window-v2/official",
);
const registered = await probeOfficial(undefined, directory);
assert.ok(
    registered.running && registered.port && registered.pages.length === 1 && registered.page,
    "需要唯一已登记的官方窗口",
);
await withOfficialAttachment(registered.launch.pid, measure, registered.page.id, directory);
