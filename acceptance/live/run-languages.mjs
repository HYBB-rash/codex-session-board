import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fedoraProfiles } from "../../dist/extensions/desktop/fedora-profiles.js";
import { requireCompatibleRpm } from "../../dist/installer/in-place/target.js";
import { officialApp } from "../../dist/installer/official-rpm.js";
import { locateModes } from "../../scripts/compatibility/diagnosis.mjs";
import { json, save } from "../../scripts/compatibility/evidence.mjs";
import {
    admission,
    fileHash,
    vendor,
    verifyAssets,
} from "../../scripts/compatibility/official.mjs";
import { runtimeRpm } from "../../scripts/compatibility/qualification.mjs";
import { rpcContract, verifyRpcCache } from "../../scripts/compatibility/rpc-contract.mjs";
import { installReference } from "../../scripts/compatibility/rpm-lab.mjs";
import { launcherReceipt, verifyLauncher } from "../../scripts/compatibility/rpm-namespace.mjs";
import { buildIndex } from "../../scripts/composer-build-index.mjs";

const runtime = resolve(import.meta.dirname, "../..");
const locales = ["zh-CN", "en-US"];

function host(input, dir, temp) {
    if (!input) {
        const { build, package: name } = requireCompatibleRpm();
        return { app: officialApp, name, version: build.codexVersion };
    }
    const referenceFile = resolve(input);
    const official = vendor(referenceFile);
    const reference = admission(runtime, official.reference);
    assert.equal(reference.status, "admitted");
    const record = { official, referenceFile, access: { reference } };
    mkdirSync(join(dir, "logs"));
    const { app, root } = installReference({ dir, record }, temp);
    const proof = launcherReceipt(root, runtime);
    verifyLauncher(
        { official: { candidate: official.reference }, access: { candidate: reference } },
        "after",
        proof,
    );
    save(join(dir, "reference.json"), { record, proof });
    return { app, name: official.reference.name, version: official.reference.version };
}

function renderer() {
    return {
        shim: fileHash(join(runtime, "dist/official/inject.js")),
        preload: fileHash(join(runtime, "dist/runtime/preload.js")),
    };
}

function inspect({ app, version, name }, dir) {
    const build = fedoraProfiles.find((entry) => entry.version === version);
    assert(build, "unreviewed language fixture for this RPM");
    verifyAssets(app, build);
    const { path } = buildIndex({
        resources: join(app, "resources"),
        out: join(dir, "index"),
        platform: "linux",
        arch: "x64",
    });
    const index = json(path);
    assert.equal(index.build.version, version);
    assert.deepEqual(index.build.archives, {
        "app.asar": build.archiveSha256,
        "webview.asar": build.rendererSha256,
    });
    const rpm = runtimeRpm({ name, ...build });
    return {
        version,
        renderer: renderer(),
        rpm,
        rpc: rpcContract(index),
        roles: locateModes(index),
    };
}

function verify(stdout, spec, probe) {
    const events = stdout
        .split("\n")
        .filter((line) => line.startsWith('{"phase":'))
        .map((line) => JSON.parse(line));
    assert(!events.some((e) => ["failure", "ownership-lost", "monitor-failed"].includes(e.phase)));
    const receipts = (phase) => events.filter((e) => e.phase === phase).map((e) => e.value);
    assert.deepEqual(receipts("runtime-rpm"), [spec.rpm]);
    const boots = probe === "restart" ? 3 : 1;
    for (const [phase, field] of [
        ["official-host", "pid"],
        ["committed-document", "context"],
    ]) {
        const entries = receipts(phase);
        assert.equal(entries.length, boots, phase);
        assert(
            entries.every((item) => item[field]),
            field,
        );
        assert.equal(new Set(entries.map((item) => item[field])).size, boots, field);
    }
    for (let boot = 1; boot <= boots; boot++) {
        const last = events.findIndex((e) => e.phase === "result");
        assert(last >= 0, "missing launch result");
        verifyBoot(events.splice(0, last + 1), spec, probe, boot);
    }
    assert.equal(events.length, 0);
}

function verifyBoot(events, spec, probe, boot) {
    function observed(key) {
        const records = events.filter((e) => e.phase === key);
        assert.equal(records.length, 1, key);
        return records[0].value;
    }
    verifyRpcCache(spec.rpc, observed("rpc-cache"));
    const fixture = observed("language-fixture");
    assert(fixture.sameUser && fixture.enabled && fixture.success);
    if (probe === "restart") {
        const samples = events.filter((e) => e.phase === "language-preference").map((e) => e.value);
        const other = spec.systemLocale;
        const choices = boot === 1 ? ["auto", other] : boot === 2 ? [other, "auto"] : ["auto"];
        assert.deepEqual(
            samples.map((s) => [s.boot, s.selected]),
            choices.map((c) => [boot, c]),
        );
    } else {
        assert.equal(events.filter((e) => e.phase === "language-menu").length, 3);
    }
    const result = observed("result");
    assert.equal(result.nonce, spec.nonce);
    assert.equal(result.probe, probe);
    assert.equal(result.status, "pass");
    if (probe === "manual") {
        const { before, after, starts, interrupts, draft } = result.continuity;
        const { threadId, turnId, status } = before;
        assert(threadId && turnId && status === "inProgress");
        assert.deepEqual(after, { ...before, status: "completed" });
        assert.deepEqual([starts, interrupts, draft], [1, 0, true]);
        const requests = events.filter(
            (e) => e.phase === "held-request" && e.value.threadId === threadId,
        );
        assert.deepEqual(
            requests.map((e) => e.value),
            [{ threadId, turnId }],
        );
    }
    assert.equal(result.version, spec.version);
    assert.equal(result.locale, spec.locale);
    assert.equal(result.localeFixture, spec.localeFixture);
    assert.deepEqual(result.lifecycle, observed("lifecycle"));
    const empty = { tasks: 0, boards: 0, host: false, commands: false, owners: 0 };
    assert.deepEqual(result.lifecycle, { initial: empty, active: 1, final: empty });
}

function exercise(app, dir, spec, probe) {
    const name = `${probe}-${spec.systemLocale}-${spec.locale}`;
    const file = join(dir, `${name}.json`);
    save(file, spec);
    const args = [
        "acceptance/live/compatibility/window.sh",
        app,
        runtime,
        file,
        join(dir, name),
        `--language-${probe}`,
    ];
    const { status, stdout, stderr, error } = spawnSync("/usr/bin/bash", args, {
        cwd: runtime,
        timeout: 150000,
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
    });
    save(join(dir, `${name}.log`), (stdout ?? "") + (stderr ?? ""));
    if (error) throw error;
    assert.equal(status, 0, name);
    verify(stdout, spec, probe);
    assert.deepEqual(renderer(), spec.renderer);
    console.log(spec.version, name, "passed");
}

assert(process.getuid?.() > 0);
const inputs = process.argv.slice(2);
const restart = inputs[0] === "--restart";
if (restart) inputs.shift();
for (const input of inputs.length ? inputs : [undefined]) {
    const dir = mkdtempSync(join(tmpdir(), "enhancer-languages-"));
    const temp = mkdtempSync(join(dir, "private-"));
    console.log({ input, evidence: dir });
    try {
        const target = host(input, dir, temp);
        const info = inspect(target, dir);
        for (const systemLocale of locales) {
            for (const locale of locales) {
                const spec = {
                    ...info,
                    nonce: randomUUID(),
                    systemLocale,
                    locale,
                    localeFixture: "offline-native-catalog",
                };
                if (restart) {
                    if (systemLocale !== locale) exercise(target.app, dir, spec, "restart");
                    continue;
                }
                exercise(target.app, dir, spec, "native");
                if (systemLocale !== locale)
                    exercise(target.app, dir, { ...spec, nonce: randomUUID() }, "manual");
            }
        }
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}
