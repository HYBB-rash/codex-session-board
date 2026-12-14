import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import electron from "electron";
import { connect, evaluate } from "../../dist/installer/official/attach.js";
import { bindDocument } from "../../dist/installer/official/document.js";
import { findCodexPages, pollOfficial, readPort } from "../../dist/installer/official/launch.js";
import {
    linuxConnectionOwner,
    linuxOwnsPort,
} from "../../dist/installer/official/linux-process.js";

assert.equal(process.platform, "linux");
assert.ok(process.getuid());
const home = mkdtempSync(join(tmpdir(), "enhancer-cdp-"));
const profile = join(home, "profile");
mkdirSync(profile, { mode: 0o700 });
const { DISPLAY, XAUTHORITY, DBUS_SESSION_BUS_ADDRESS } = process.env;
const app = spawn(electron, [join(import.meta.dirname, "official-window-fixture.cjs")], {
    env: {
        HOME: home,
        DISPLAY,
        XAUTHORITY,
        DBUS_SESSION_BUS_ADDRESS,
        PATH: "/usr/bin:/bin",
        LANG: "C.UTF-8",
    },
    stdio: ["pipe", "pipe", "pipe"],
});
const exited = once(app, "exit");
app.stderr.resume();
const output = createInterface({ input: app.stdout });
async function open() {
    const port = readPort(profile);
    assert.ok(port && linuxOwnsPort(port, app.pid), "unexpected real listener");
    const pages = await findCodexPages(port);
    assert.equal(pages.length, 1);
    const page = pages[0];
    const socket = await connect(page.webSocketDebuggerUrl, 4000, (local) =>
        linuxConnectionOwner(app.pid, port, local),
    );
    try {
        return await bindDocument(socket, page.id);
    } catch (error) {
        socket.close();
        throw error;
    }
}

async function coldConnection() {
    const link = await open();
    try {
        assert.ok(await evaluate(link, `window.top === window && typeof require === 'undefined'`));
        const added = await link.call("Runtime.addBinding", { name: "fixtureBridge" });
        assert.equal(added.error, undefined);
        let calls = 0;
        link.onEvent((method) => {
            if (method === "Runtime.bindingCalled") calls++;
        });
        const shim = readFileSync("dist/official/inject.js", "utf8");
        await evaluate(link, `window.__officialBridgeSend=window.fixtureBridge;\n${shim}`);
        assert.ok(
            await evaluate(
                link,
                `window.__officialBridgeInstalled && typeof frames[0].fixtureBridge === 'undefined'`,
            ),
        );
        await evaluate(
            link,
            `window.__officialRequire('electron').ipcRenderer.send('fixture:read')`,
        );
        assert.equal(calls, 1);
        await evaluate(
            link,
            `window.__officialBridgeHost = window.__codexEnhancerHost = { stop() {window.fixtureRetired = true} }; true`,
        );
    } finally {
        link.close();
    }
}

try {
    const line = await Promise.race([
        once(output, "line", { signal: AbortSignal.timeout(15000) }),
        exited,
    ]);
    assert.match(String(line[0]), /^fixture-ready /);
    console.log(line[0]);
    await coldConnection();
    await delay(15800);
    const next = await open();
    try {
        assert.ok(
            await evaluate(
                next,
                `window.fixtureRetired && !window.__officialBridgeInstalled && !window.__officialRequire`,
            ),
        );
        let retired = false;
        next.onEvent((method) => {
            if (method === null) retired = true;
        });
        await next.call("Page.reload").catch(() => {});
        assert.ok(await pollOfficial(3000, () => retired || undefined));
        await assert.rejects(evaluate(next, "true"), /失效/);
        console.log(
            "fixture-only sandbox + socket pair + main world + lease expiry + reload revocation passed",
        );
    } finally {
        next.close();
    }
} finally {
    app.stdin.on("error", () => {});
    app.stdin.end("exit\n");
    await exited;
    rmSync(home, { recursive: true, force: true });
}
