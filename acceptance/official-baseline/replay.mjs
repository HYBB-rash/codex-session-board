import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import baseline from "./index.json" with { type: "json" };

const root = resolve(process.env.CODEX_BASELINE_ROOT ?? join(import.meta.dirname, "../.."));
const load = createRequire(join(root, "package.json"));
assert.equal(load("./package.json").version, baseline.version, `Rebuild ${baseline.commit} first`);
const dist = join(root, "dist");
for (const [file, expected] of Object.entries(baseline.sha256)) {
    const actual = createHash("sha256")
        .update(readFileSync(join(dist, file)))
        .digest("hex");
    assert.equal(actual, expected, `Rebuild ${baseline.commit} before replaying ${file}`);
}

function scratch(t) {
    const dir = mkdtempSync(join(tmpdir(), "enhancer-p0-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function save(path, text) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, { flag: "wx" });
}

const port = 59381;
const target = {
    id: "p0",
    type: "page",
    url: "app://-/index.html",
    webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/p0`,
};

function endpoint(t, platform) {
    const dir = scratch(t);
    const old = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { ...old, value: platform });
    t.after(() => Object.defineProperty(process, "platform", old));
    const output = join(dir, "dist");
    cpSync(dist, output, { recursive: true });
    const module = (name) => load(join(output, "installer/official", `${name}.js`));
    const launch = module("launch");
    const pid = 4512;
    const appDir = join(dir, "Example.app");
    const dataDir = join(dir, "profile");
    const binary = join(appDir, "Contents/MacOS/Example");
    const receipt = { appDir, dataDir, binary, pid, created: "10", startedAt: "fixture" };
    save(binary, "");
    save(join(dataDir, "DevToolsActivePort"), `${port}\n/devtools/browser/stale\n`);
    const list = t.mock.method(globalThis, "fetch", async (address) => {
        assert.equal(address, `http://127.0.0.1:${port}/json/list`);
        return Response.json([target]);
    });
    t.mock.method(process, "kill", (id, signal) => {
        assert.equal(signal, 0);
        assert.equal(id, pid);
        if (platform === "darwin") throw new Error("PID has exited");
        return true;
    });
    return { dir, module, launch, list, receipt };
}

function win(t) {
    const app = endpoint(t, "win32");
    const { dir, module, receipt } = app;
    save(join(dir, "state/official/launch.json"), JSON.stringify(receipt));
    const { pid, binary, created } = receipt;
    const snapshot = {
        instances: [{ pid, binary, created }],
        listeners: [{ pid, address: "127.0.0.1" }],
    };
    t.mock.method(module("windows"), "windowsSnapshot", () => snapshot);
    t.mock.method(module("windows"), "windowsProcessCreated", () => "controller");
    return { ...app, snapshot };
}

async function deadMac(t) {
    const { receipt, launch } = endpoint(t, "darwin");
    const child = load("node:child_process");
    t.mock.method(child, "execFileSync", () => "");
    t.mock.method(child, "spawn", () => ({ pid: receipt.pid, unref() {} }));
    assert.equal(launch.isRunning(receipt.pid), false);
    const result = await launch.launchOfficial(receipt);
    return {
        deadAccepted: result.pid === receipt.pid,
        staleReceipt: launch.readLaunch()?.pid === receipt.pid,
    };
}

async function noSidebar(t) {
    const { dir, module, launch, receipt } = win(t);
    let now = 0;
    let mounts = 0;
    let bindings = 0;
    const page = await launch.probeOfficial(receipt.pid);
    const attach = module("attach");
    t.mock.method(attach, "attachOfficial", async (_pid, pageId) => {
        assert.equal(pageId, target.id);
        return {
            port,
            connection: {
                onEvent() {},
                close() {},
                async call(method) {
                    if (method === "Runtime.addBinding") bindings++;
                    return {};
                },
            },
        };
    });
    t.mock.method(attach, "evaluate", async (_, expression) => {
        if (!expression.startsWith("Boolean(") || !expression.includes("querySelector"))
            return true;
        mounts++;
        return false;
    });
    t.mock.method(Date, "now", () => now);
    t.mock.method(load("node:timers/promises"), "setTimeout", async (ms) => {
        now += ms;
        await new Promise((resolve) => setImmediate(resolve));
    });
    await assert.rejects(module("board").serveOfficialBoard(), /没有在限定时间内挂载看板/);
    const log = readFileSync(join(dir, "logs/official-board.log"), "utf8");
    assert.match(log, /会话看板入口没有出现在原生侧栏/);
    return {
        pageFound: page.page?.id === target.id,
        binding: bindings > 0,
        checkedMount: mounts > 0,
        ready: existsSync(join(dir, "state/official/board.json")),
        timeout: now >= 30000,
    };
}

async function windowsPaths() {
    const { createDesktopConnection, localHostId } = load(
        "./dist/extensions/desktop/connection.js",
    );
    const rejected = [];
    for (const home of [
        "/home/tester/.codex",
        String.raw`C:\Users\tester\.codex`,
        String.raw`\\host\share\.codex`,
    ]) {
        const desktop = createDesktopConnection({
            bootstrap: () => ({ catalogHostIds: [localHostId] }),
            sidebar: async () => home,
        });
        desktop.knownHosts();
        const value = desktop.dataHome(desktop.capture(localHostId), {
            accountId: "fixture",
            userId: "tester",
        });
        if (home.startsWith("/")) assert.equal(await value, home);
        else {
            await assert.rejects(value, /目标主机的 Codex 数据目录无效/);
            rejected.push(home);
        }
    }
    return rejected;
}

function manifest(t) {
    const dir = scratch(t);
    const output = join(dir, "dist");
    const { verifyRelease, versionManifest } = load("./dist/installer/release/manifest.js");
    cpSync(dist, output, {
        recursive: true,
        filter: (source) => source !== join(dist, "official/inject.js"),
    });
    save(
        join(dir, "release.json"),
        JSON.stringify(versionManifest(output, baseline.version, "linux-x86_64")),
    );
    assert.equal(existsSync(join(output, "official/inject.js")), false);
    const verified = verifyRelease(dir, "linux-official");
    return { missingShimAccepted: verified.version === baseline.version };
}

function migration(t) {
    const dir = scratch(t);
    const source = join(dir, "old");
    const destination = join(dir, "target");
    const record = "session-board/records.json";
    const original = '{"old":"preserve"}';
    save(join(source, record), original);
    save(join(destination, "session-board/config.json"), "{}");
    const { migrateLinuxBoard } = load("./dist/installer/official/linux-migration.js");
    const result = migrateLinuxBoard(destination, source);
    assert.equal(readFileSync(join(source, record), "utf8"), original);
    return { reported: result !== undefined, transferred: existsSync(join(destination, record)) };
}

async function controllerDeath(t) {
    const page = new EventTarget();
    const stop = t.mock.fn();
    page.__officialBridgeSend = () => {};
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
    runInNewContext(readFileSync(join(dist, "official/inject.js"), "utf8"), {
        window: page,
        Date,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
    });
    page.__officialBridgeHost = page.__codexEnhancerHost = { stop };
    const ipc = page.__officialRequire("electron").ipcRenderer;
    const rejected = assert.rejects(ipc.invoke("codex-enhancer:ui-items"), /超时/);
    t.mock.timers.tick(120000);
    await rejected;
    const observed = {
        stillInstalled: page.__officialBridgeInstalled,
        automaticStops: stop.mock.callCount(),
    };
    page.dispatchEvent(new Event("pagehide"));
    assert.equal(stop.mock.callCount(), 1);
    return observed;
}

async function endpointChange(t) {
    const { module, snapshot, receipt, list } = win(t);
    const { attachOfficial } = module("attach");
    const [instance] = snapshot.instances;
    const [listener] = snapshot.listeners;
    instance.created = "20";
    await assert.rejects(attachOfficial(receipt.pid), /没有可用的调试端口/);
    instance.created = receipt.created;
    listener.pid++;
    await assert.rejects(attachOfficial(receipt.pid), /没有可用的调试端口/);
    assert.equal(list.mock.callCount(), 0);
    listener.pid--;
    const close = t.mock.fn();
    t.mock.method(globalThis, "WebSocket", function socket() {
        const channel = new EventTarget();
        channel.close = close;
        queueMicrotask(() => {
            listener.pid++;
            channel.dispatchEvent(new Event("open"));
        });
        return channel;
    });
    await assert.rejects(attachOfficial(receipt.pid), /归属已变更/);
    return { lists: list.mock.callCount(), released: close.mock.callCount() };
}

const probes = {
    deadMac,
    noSidebar,
    windowsPaths,
    manifest,
    migration,
    controllerDeath,
    endpointChange,
};
assert.deepEqual(Object.keys(probes), Object.keys(baseline.cases));
for (const [id, probe] of Object.entries(probes)) {
    const sample = baseline.cases[id];
    test(`P0 historical ${id} — ${sample.input}`, async (t) => {
        const observed = await probe(t);
        t.diagnostic(JSON.stringify({ id, observed, required: sample.required }));
        assert.deepEqual(observed, sample.observed);
    });
}
