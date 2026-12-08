import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readSettings } from "../../extensions/settings.js";
import { boardStorageChannels, cloudWorkspaceScope, saveCloudWorkspace } from "./storage.js";

test("desktop cloud preferences are per workspace and override the legacy pilot list", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "cloud-workspace-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const first = JSON.stringify(["workspace-one", "same-user"]);
    const second = JSON.stringify(["workspace-two", "same-user"]);
    const firstScope = cloudWorkspaceScope(first);
    const secondScope = cloudWorkspaceScope(second);
    const config = JSON.stringify({ cloudSessionScopes: [firstScope], recentResults: true });
    const setting = (account: string) =>
        readSettings(
            boardStorageChannels(directory, "desktop").get("codex-enhancer:board-config")?.(
                account,
            ),
        );
    writeFileSync(join(directory, "config.json"), config);
    assert(setting(first).cloudSessionScopes?.includes(firstScope));
    assert.equal(setting(second).cloudSessionScopes?.includes(secondScope), false);
    saveCloudWorkspace(directory, firstScope, false);
    saveCloudWorkspace(directory, secondScope, true);
    assert.equal(setting(first).cloudSessionScopes?.includes(firstScope), false);
    assert(setting(second).cloudSessionScopes?.includes(secondScope));
    assert(setting(first).recentResults);
    saveCloudWorkspace(directory, firstScope, true);
    assert(setting(first).cloudSessionScopes?.includes(firstScope));
    assert(setting(second).cloudSessionScopes?.includes(secondScope));
    assert.equal(readFileSync(join(directory, "config.json"), "utf8"), config);
});

for (const surface of ["desktop", "official"] as const) {
    test(`${surface} notifies only after a cloud record is stored`, (t) => {
        const directory = mkdtempSync(join(tmpdir(), "cloud-record-notice-"));
        t.after(() => rmSync(directory, { recursive: true, force: true }));
        const account = cloudWorkspaceScope(JSON.stringify(["workspace", "user"]));
        const id = JSON.stringify(["chatgpt", account, "conversation"]);
        const channel = "codex-enhancer:cloud-board-records";
        const reopened = boardStorageChannels(directory, surface).get(channel);
        const observed: unknown[] = [];
        const records = boardStorageChannels(directory, surface, () =>
            observed.push(reopened?.(account)),
        ).get(channel);
        assert(records);
        assert.deepEqual(records(account), {});
        const record = { note: "Saved", state: "review", version: 1, inputVersion: 0 };
        const write = { account, id, expected: 0, record };
        records(write);
        assert.throws(() => records(write), /卡片已更新/);
        assert.deepEqual(records(account), { [id]: record });
        assert.deepEqual(observed, [{ [id]: record }]);
    });
}
