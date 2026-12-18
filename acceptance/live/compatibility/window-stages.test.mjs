import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verifyWindowInputs } from "../../../scripts/compatibility/stages.mjs";

function fixture(t, status = "pending", historical = true) {
    const root = mkdtempSync(join(tmpdir(), "window evidence-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = join(root, "runs", "record");
    const work = join(root, ".work-Abc123");
    const steps = [];
    const windows = {};
    const official = { reference: { version: "1.2.3" }, candidate: { version: "1.2.4" } };
    const record = {
        status,
        historical,
        official,
        steps,
        windows,
        access: { installed: { status: "not-installed" } },
    };
    const add = (name, program, ...args) => steps.push({ name, program, args });
    const save = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value));
    const paths = { before: join(work, "product") };
    if (status === "pending") attachInstallation(dir, work, record, paths, save, add);
    addWindows(dir, work, record, paths, save, add);
    const check = () => verifyWindowInputs(dir, record);
    return { check, save, record, dir, step: (name) => steps.find((s) => s.name === name) };
}

function attachInstallation(dir, work, record, paths, save, add) {
    const { historical } = record;
    const release = "a".repeat(64);
    const installed = join(
        work,
        "isolated-install-qPas16/data/codex-enhancer/official/state/releases",
        release,
    );
    const version = "1.0.0-p1.test";
    record.candidate = { version, installation: { release } };
    paths.after = join(work, "verification");
    paths.installed = installed;
    mkdirSync(join(dir, "logs"), { recursive: true });
    save("logs/isolated-install.log", { installed, version, release });
    save("logs/installed-detect.log", {
        dataDir: join(work, "isolated-install-qPas16/.config/Codex"),
    });
    for (const action of ["install", "uninstall"])
        add(
            `isolated-${action}`,
            process.execPath,
            join(work, historical ? "tools" : "product", "scripts/compatibility/install.mjs"),
            action,
            version,
            release,
        );
    add("installed-detect", process.execPath, "dist/bin/codex-enhancer.js", "detect");
}

function addWindows(dir, work, { official, windows }, paths, save, add) {
    for (const side of ["reference", "candidate"]) {
        const host = side === "reference" ? join(work, "rpm/usr/lib/chatgpt") : "/usr/lib/chatgpt";
        const out = join(dir, "indexes", side);
        const resources = join(host, "resources");
        const { version } = official[side];
        mkdirSync(out, { recursive: true });
        save(`indexes/${side}/index.json`, { build: { resources, version } });
        add(
            `index-${side}`,
            process.execPath,
            "scripts/composer-build.mjs",
            "index",
            "--platform",
            "linux",
            "--arch",
            "x64",
            "--resources",
            resources,
            "--out",
            out,
        );
        for (const [phase, runtime] of Object.entries(paths)) {
            const name = `${phase}-${side}`;
            const file = `${name}.case.json`;
            save(file, { version, nonce: randomUUID() });
            windows[name] = { version };
            add(
                name,
                "/usr/bin/bash",
                "acceptance/live/compatibility/window.sh",
                host,
                runtime,
                join(dir, file),
                join(dir, name),
            );
        }
    }
}

test("the baseline, patch and installed copy each use both indexed official hosts", (t) => {
    for (const historical of [true, false])
        for (const status of ["compatible", "pending"]) fixture(t, status, historical).check();
});

test("window provenance rejects a rerouted host, runtime, case, result, or installer", (t) => {
    const { check, step } = fixture(t);
    for (const [name, index] of [
        ["index-reference", 7],
        ["index-candidate", 9],
        ["before-reference", 0],
        ["before-candidate", 1],
        ["after-reference", 2],
        ["after-candidate", 3],
        ["installed-reference", 4],
        ["isolated-install", 3],
        ["isolated-uninstall", 0],
        ["installed-detect", 0],
    ]) {
        const { args } = step(name);
        const previous = args[index];
        args[index] += ".changed";
        assert.throws(check, undefined, name);
        args[index] = previous;
    }
    step("installed-candidate").args[2] = step("before-candidate").args[2];
    assert.throws(check);
});

test("distinct case files cannot reuse a window nonce across test phases", (t) => {
    const { check, save } = fixture(t);
    const value = { version: "1.2.4", nonce: randomUUID() };
    save("before-candidate.case.json", value);
    save("installed-candidate.case.json", value);
    assert.throws(check, /duplicate window nonce/);
});

test("the selected runtime is exactly the release observed on the target host", (t) => {
    const { record, dir, save, check, step } = fixture(t, "compatible", false);
    const release = "b".repeat(64);
    record.access.installed = { status: "admitted", release };
    const name = "selected-candidate";
    const version = record.official.candidate.version;
    record.windows[name] = { version };
    save(`${name}.case.json`, { version, nonce: randomUUID() });
    const selected = join(dir, "data/codex-enhancer/official/state/releases", release);
    record.steps.push({
        ...step("before-candidate"),
        name,
        args: [
            "acceptance/live/compatibility/window.sh",
            "/usr/lib/chatgpt",
            selected,
            join(dir, `${name}.case.json`),
            join(dir, name),
        ],
    });
    check();
    step(name).args[2] = selected.replace(release, "c".repeat(64));
    assert.throws(check);
});

test("index content and installation receipts must name the exercised resources", (t) => {
    const { check, save } = fixture(t);
    save("indexes/candidate/index.json", { build: { resources: "/other", version: "1.2.4" } });
    assert.throws(check);
    const installation = fixture(t);
    installation.save("logs/isolated-install.log", {
        version: "1.0.0-p1.test",
        release: "a".repeat(64),
        installed: "/unrelated",
    });
    assert.throws(installation.check);
});

test("a private target must be the same private installation for indexing, regression and installed archive", (t) => {
    const { record, step, save, check } = fixture(t);
    record.lab = { mode: "private-rpm-root" };
    assert.throws(check);
    const trial = join(step("before-reference").args[2], "../trial/usr/lib/chatgpt");
    const resources = join(trial, "resources");
    const version = record.official.candidate.version;
    step("index-candidate").args[7] = resources;
    save("indexes/candidate/index.json", { build: { resources, version } });
    for (const phase of ["before", "after", "installed"]) {
        assert.throws(check);
        step(`${phase}-candidate`).args[1] = trial;
    }
    check();
    step("installed-candidate").args[1] = "/usr/lib/chatgpt";
    assert.throws(check);
});

test("missing, rerouted or cross-installed supplemental windows invalidate the whole delivery", (t) => {
    const { record, save, dir, step, check } = fixture(t);
    const version = "26.3.1";
    const side = "rpm-26-3-1";
    record.variants = { [side]: { rpm: { version } } };
    assert.throws(check);
    const work = join(step("before-reference").args[2], "..");
    const app = join(work, side, "usr/lib/chatgpt");
    const resources = join(app, "resources");
    const path = join(dir, "indexes", side);
    mkdirSync(path);
    save(`indexes/${side}/index.json`, { build: { resources, version } });
    const index = structuredClone(step("index-reference"));
    index.name = `index-${side}`;
    index.args[7] = resources;
    index.args[9] = path;
    record.steps.push(index);
    for (const phase of ["before", "after", "installed"]) {
        assert.throws(check);
        const trial = structuredClone(step(`${phase}-reference`));
        const name = `${phase}-${side}`;
        const file = `${name}.case.json`;
        record.windows[name] = { version };
        save(file, { version, nonce: randomUUID() });
        trial.name = name;
        trial.args[1] = app;
        trial.args[3] = join(dir, file);
        trial.args[4] = join(dir, name);
        record.steps.push(trial);
    }
    check();
    const archived = step(`installed-${side}`);
    archived.args[2] = step(`after-${side}`).args[2];
    assert.throws(check);
    archived.args[2] = step("installed-reference").args[2];
    check();
    index.args[7] = step("index-reference").args[7];
    assert.throws(check);
});

test("a successful window needs its own supplemental locale, archive, and independent nonce", async (t) => {
    const { localePolicy, language } = await import("../../../scripts/compatibility/languages.mjs");
    const { record, save, check, step } = fixture(t);
    record.localePolicy = localePolicy;
    const names = Object.keys(record.windows);
    for (const name of names) {
        const { version } = record.windows[name];
        Object.assign(record.windows[name], { status: "pass", locale: "en-US" });
        save(`${name}.case.json`, { nonce: randomUUID(), version, locale: "en-US" });
    }
    for (const name of names) {
        assert.throws(check);
        const trial = structuredClone(step(name));
        const other = name.replace("-", "-zh-");
        const { version } = record.windows[name];
        record.windows[other] = { version, status: "pass", ...language("after-zh") };
        trial.name = other;
        trial.args[3] = trial.args[3].replace(`${name}.case`, `${other}.case`);
        trial.args[4] = trial.args[4].replace(name, other);
        record.steps.push(trial);
        save(`${other}.case.json`, { nonce: randomUUID(), version, ...language("after-zh") });
    }
    check();
    const versionV = record.windows["installed-candidate"].version;
    const file = "installed-zh-candidate.case.json";
    for (const options of [
        { locale: "zh-CN" },
        { locale: "en-US", localeFixture: "offline-native-catalog" },
        { locale: "zh-CN", localeFixture: "other" },
    ]) {
        save(file, { nonce: randomUUID(), version: versionV, ...options });
        assert.throws(check, /locale|fixture/);
    }
    save(file, { nonce: randomUUID(), version: versionV, ...language("installed-zh") });
    check();
    step("installed-zh-candidate").args[2] = step("after-candidate").args[2];
    assert.throws(check);
});
