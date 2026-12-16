import assert from "node:assert/strict";
import { networkInterfaces, userInfo } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { probeOfficial } from "./dist/installer/official/launch.js";

assert.equal(process.cwd(), "/home/tester/runtime");
assert.equal(userInfo().homedir, "/home/tester");
assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);

async function firstPage() {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
        const host = await probeOfficial(
            undefined,
            "../.local/share/codex-enhancer/official/state/window-v2/official",
        );
        if (host.running && host.page && host.port) {
            assert.equal(host.pages.length, 1);
            return { page: host.page, port: host.port };
        }
        await delay(200);
    }
    throw new Error("No verified window in the offline guest");
}

const { page, port } = await firstPage();
process.env.APP_CDP_PORT = String(port);
const { connect, model, seedIdentity, until } = await import("./native-composer-cdp.mjs");
const client = connect(page);
try {
    await until(async () => {
        await client.button("Skip");
        return client.evaluate('!!document.querySelector("[data-app-shell-workspace]")');
    }, "offline onboarding");
    const owner = await seedIdentity(client);
    assert.ok(owner.accountId && owner.userId);
    console.log("Offline fixture identity in the official test window");
} finally {
    client.close();
    model.close();
}
