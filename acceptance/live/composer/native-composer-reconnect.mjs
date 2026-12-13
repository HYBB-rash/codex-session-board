import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
    connect,
    mark,
    model,
    openDrawer,
    seedIdentity,
    targets,
    until,
} from "./native-composer-cdp.mjs";

const root = "/home/tester/.local/share/codex-enhancer/official/state/official";
const cli = process.argv[2];
assert.equal(process.cwd(), "/home/tester/runtime");
assert.equal(process.env.HOME, "/home/tester");
assert.equal(cli, "/tmp/candidate/dist/bin/codex-enhancer.js");
const { linuxProcess, ownsLinuxLaunch } = createRequire(import.meta.url)(
    "./dist/installer/official/linux-process.js",
);
const receipt = (name) => JSON.parse(readFileSync(`${root}/${name}.json`, "utf8"));
const launch = receipt("launch");
const old = receipt("board");
assert(ownsLinuxLaunch(launch));
assert.equal(old.appPid, launch.pid);
assert(old.created && Number.isSafeInteger(old.pid) && old.pid > 1 && old.pid !== launch.pid);
const page = await until(async () => (await targets())[0], "running official window");
const client = connect(page);
try {
    await seedIdentity(client);
    await until(
        () => client.evaluate("Boolean(window.__officialRequire && window.__codexEnhancerHost)"),
        "original board",
    );
    await client.evaluate(
        `window.fixtureBefore={document,owner:window.__codexEnhancerHost,ipc:window.__officialRequire("electron").ipcRenderer};true`,
    );
    const live = linuxProcess(old.pid);
    assert.equal(live?.created, old.created);
    assert(live.args.includes("official") && live.args.includes("serve"));
    process.kill(old.pid, "SIGKILL");
    await until(() => !linuxProcess(old.pid), "test service terminated");
    assert(ownsLinuxLaunch(launch));
    await client.evaluate(
        `window.fixtureBefore.stale=window.fixtureBefore.ipc.invoke("codex-enhancer:ui-items").then(()=>"resolved",()=>"cancelled");true`,
    );
    execFileSync(process.execPath, [cli, "official", "start"], { timeout: 40000 });
    const fresh = receipt("board");
    assert.equal(fresh.appPid, launch.pid);
    assert.notEqual(fresh.pid, old.pid);
    assert.equal(linuxProcess(fresh.pid)?.created, fresh.created);
    const state = await client.evaluate(`(async()=>{
        const before=window.fixtureBefore;
        const reply=await window.__officialRequire("electron").ipcRenderer.invoke("codex-enhancer:ui-items");
        return {sameDocument:before.document===document,newOwner:before.owner!==window.__codexEnhancerHost,
            stale:await Promise.race([before.stale,new Promise(resolve=>setTimeout(()=>resolve("pending"),150))]),
            liveReply:reply.items.some(item=>item.id==="session-board")};
    })()`);
    mark("official-reconnect", state);
    assert.deepEqual(state, {
        sameDocument: true,
        newOwner: true,
        stale: "cancelled",
        liveReply: true,
    });
    await openDrawer(client);
    const mounted = await client.evaluate(
        `({launchers:document.querySelectorAll("[data-codex-enhancer-tasks]").length, boards:document.querySelectorAll("[data-codex-enhancer-wide-board]").length})`,
    );
    mark("official-reconnect-mount", mounted);
    assert.deepEqual(mounted, { launchers: 1, boards: 1 });
} finally {
    client.close();
    model.close();
}
