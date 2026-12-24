import assert from "node:assert/strict";
import test from "node:test";
import { getLocale, setLocale } from "../../i18n/core.js";
import { dialogCommand } from "./desktop-dialog.js";
import { type DesktopPorts, runDesktop } from "./desktop-setup.js";

function trial(accepted = false, trusted = false) {
    const steps: string[] = [];
    const ports: DesktopPorts = {
        version: "1.0.0",
        targets: ["26.1.2", "26.1.4"],
        exclusive: (task) => task(),
        async detect() {
            steps.push("detect");
            return { version: "26.1.2", build: "first" };
        },
        trusted: () => trusted,
        consent: (value) => steps.push(value ? "trust" : "revoke"),
        start: async () => steps.push("start"),
        stop: async () => steps.push("stop"),
        dialog: ({ confirm }) => {
            steps.push(confirm ? "confirm" : "info");
            return accepted;
        },
    };
    return { ports, steps };
}

test("first launch needs explicit consent after host verification, then checks the exact build again", async () => {
    const cancel = trial();
    await runDesktop("start", cancel.ports, "linux");
    assert.deepEqual(cancel.steps, ["detect", "confirm"]);
    const allow = trial(true);
    await runDesktop("start", allow.ports, "darwin");
    assert.deepEqual(allow.steps, ["detect", "confirm", "detect", "trust", "start"]);
    const reopen = trial(false, true);
    await runDesktop("start", reopen.ports, "win32");
    assert.deepEqual(reopen.steps, ["detect", "start"]);
    const status = trial();
    await runDesktop("status", status.ports, "linux");
    assert.deepEqual(status.steps, ["detect", "info"]);
});

test("a replaced or unsupported client cannot prompt for consent on an unknown build or launch", async () => {
    const { steps, ports } = trial(true);
    ports.exclusive = (task) => {
        steps.push("lock");
        return task();
    };
    ports.detect = async () => {
        throw new Error("unknown");
    };
    await assert.rejects(runDesktop("start", ports, "linux"), /unknown/);
    assert.deepEqual(steps, []);
    ports.exclusive = (task) => task();
    let seen = 0;
    ports.detect = async () => ({ build: String(++seen), version: "26.1.2" });
    await assert.rejects(runDesktop("start", ports, "linux"), { issue: "changed" });
    assert.deepEqual(steps, ["confirm"]);
});

test("revocation survives a host update and precedes stopping the controller", async () => {
    const { steps, ports } = trial(true, true);
    await runDesktop("disable", ports, "darwin");
    assert.deepEqual(steps, ["confirm", "revoke", "stop", "info"]);
    const cancel = trial(false, true);
    await runDesktop("disable", cancel.ports, "win32");
    assert.deepEqual(cancel.steps, ["confirm"]);
});

test("desktop dialogs keep untrusted text in data and make consent opt-in", (t) => {
    const prompt = { title: "测试", text: "<b>hello</b> 'Test'", confirm: "启用" };
    const linux = dialogCommand(prompt, "linux");
    assert(linux.args.includes("--no-markup"));
    assert(linux.args.includes("--default-cancel"));
    const mac = dialogCommand(prompt, "darwin");
    assert.deepEqual(mac.args.slice(-3), [prompt.title, prompt.text, prompt.confirm]);
    const previous = process.env;
    t.after(() => {
        process.env = previous;
    });
    process.env = { ...previous, SystemRoot: "C:\\Windows" };
    const win = dialogCommand(prompt, "win32");
    const script = Buffer.from(win.args.at(-1) ?? "", "base64").toString("utf16le");
    assert(script.includes("''Test''"));
    assert(script.includes("'Button2'"));
});

test("version advice does not claim support for intervening official builds", async () => {
    const { ports, steps } = trial();
    const screens: string[] = [];
    ports.dialog = ({ text }) => {
        screens.push(text);
        return false;
    };
    await runDesktop("start", ports, "linux");
    await runDesktop("status", ports, "linux");
    assert(screens[0] && screens[1]);
    assert.match(screens[0], /26\.1\.2.*1\.0\.0/);
    assert.match(screens[1], /26\.1\.2.*26\.1\.4/);
    assert.doesNotMatch(screens[1], /26\.1\.3/);
    assert.deepEqual(steps, ["detect", "detect"]);
});

test("changing languages keeps agreement explicit and translates safety advice and cancel actions", async (t) => {
    const before = getLocale();
    t.after(() => setLocale(before));
    const { ports, steps } = trial();
    const versions = ports.targets;
    for (const [language, consent, cancel, risk, upgrade] of [
        ["zh-CN", "同意并启用", "取消", "其他本机程序", "官方升级"],
        ["en-US", "Agree and enable", "Cancel", "without authentication", "Official updates"],
    ] as const) {
        setLocale(language);
        ports.dialog = (prompt) => {
            assert.equal(prompt.confirm, consent);
            assert.ok(prompt.text.includes(risk));
            assert.ok(prompt.text.includes(upgrade));
            const linux = dialogCommand(prompt, "linux");
            assert.ok(linux.args.includes(`--cancel-label=${cancel}`));
            assert.ok(linux.args.includes("--default-cancel"));
            const mac = dialogCommand(prompt, "darwin");
            assert.deepEqual(mac.args.slice(-4), [cancel, prompt.title, prompt.text, consent]);
            return false;
        };
        await runDesktop("start", ports, "linux");
    }
    assert.deepEqual(steps, ["detect", "detect"]);
    assert.equal(ports.targets, versions);
});
