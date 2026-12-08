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
