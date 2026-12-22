import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { diagnose } from "./diagnosis.mjs";
import { json, save, windowErrors } from "./evidence.mjs";
import { language, localePolicy } from "./languages.mjs";
import { sameBuild, verifyAssets } from "./official.mjs";
import { describeError } from "./progress.mjs";
import { expectedBuild, rpcFor, rpmFor, runtimeRpm } from "./qualification.mjs";
import { negativeControls } from "./receipt-controls.mjs";
import { rpcContract } from "./rpc-contract.mjs";
import { trialBeforeWindow } from "./trial.mjs";
import { verifyWindowReceipts } from "./window-receipts.mjs";
import { sha256 } from "./workspace.mjs";

export function build(run, folder, phase) {
    run.command(`${phase}-dependencies`, folder, "npm", [
        "ci",
        "--no-fund",
        "--no-audit",
        "--prefer-offline",
    ]);
    run.command(`${phase}-build`, folder, "npm", ["run", "build"], {
        env: { ...process.env, CODEX_ENHANCER_BUILD: "core" },
    });
}

export function scan(run, context, side, expected = expectedBuild(run.record, side)) {
    const { tools, apps } = context;
    const out = join(run.dir, "indexes", side);
    run.command(`index-${side}`, tools, process.execPath, [
        "scripts/composer-build.mjs",
        "index",
        "--platform",
        "linux",
        "--arch",
        "x64",
        "--resources",
        join(apps[side], "resources"),
        "--out",
        out,
    ]);
    const index = json(join(out, "index.json"));
    const { version, archiveSha256, rendererSha256 } = expected;
    assert.equal(index.build.version, version);
    assert.deepEqual(index.build.archives, {
        "app.asar": archiveSha256,
        "webview.asar": rendererSha256,
    });
    return index;
}

export function indexBoth(run, context, inspection) {
    const reference = scan(run, context, "reference"),
        candidate = scan(run, context, "candidate", inspection);
    return run.step("mode-evidence", () => {
        const analysis = diagnose(reference, candidate, { health: sameBuild(run.record.official) });
        save(join(run.dir, "analysis.json"), analysis);
        assert.equal(analysis.decision, "runtime-verification-required", analysis.reason);
        const summary = (index) => ({
            records: index.records.length,
            resources: index.resources.length,
            scanned: index.assetCoverage.scannedPackedJavaScript,
        });
        run.record.rpc = { reference: rpcContract(reference), candidate: rpcContract(candidate) };
        run.record.scan = {
            reference: summary(reference),
            candidate: summary(candidate),
            counts: analysis.counts,
            automaticallyEnablesBindings: false,
        };
        return analysis.roles;
    });
}

function checkFactories(samples, roles) {
    assert.equal(samples.length, 3);
    for (const [i, role] of [roles.mode, roles.commands, roles.preference].entries()) {
        const { id, source, shape } = samples[i];
        assert.equal(role.id, id);
        assert.deepEqual(Object.keys(shape).sort(), role.exports);
        assert(
            [`${id}:(${source})`, `${id}:${source}`, source].some((s) => sha256(s) === role.sha256),
        );
    }
    assert(Object.values(samples[0].shape).includes("object"));
    for (const arity of [1, 2, 3]) assert(Object.values(samples[1].shape).includes(arity));
}

const choices = ["ChatGPT Work", "Codex", "Enhancer"];

function verifyRegression({ status, state, continuity }) {
    assert(!continuity);
    if (status === "menu-regression" || status === "menu-commands-regression") {
        assert.deepEqual(state, {
            rows: choices.slice(0, 2),
            mode: "work",
            commands: status === "menu-regression",
        });
        return;
    }
    assert.equal(status, "mode-regression");
    const { rows, mode, commands } = state;
    assert.equal(typeof commands, "boolean");
    assert(mode === null || (mode === "work" && !commands));
    assert.deepEqual(rows, mode ? choices : choices.slice(0, 2));
}

function verifyOwnership(checkpoints) {
    assert(Array.isArray(checkpoints) && checkpoints.length === 3, "missing shortcut ownership");
    let last = 0;
    for (const pair of checkpoints) {
        assert(Array.isArray(pair) && pair.length === 2);
        for (const sequence of pair) {
            assert(
                Number.isSafeInteger(sequence) && sequence > last,
                "missing fresh monitor check",
            );
            last = sequence;
        }
    }
}

function continuity(proof) {
    const { before, after, visits, starts, interrupts, draft } = proof;
    assert(before.threadId && before.turnId && before.status === "inProgress");
    assert.deepEqual(after, { ...before, status: "completed" });
    assert.deepEqual([starts, interrupts, draft], [1, 0, true]);
    assert.deepEqual(
        proof.searchShortcut,
        [true, false, true],
        "missing or invalid Ctrl+K behavior",
    );
    verifyOwnership(proof.shortcutOwnership);
    const order = [1, 2, 1, 0, 2, 0, 1, 2, 0, 2, 1, 0];
    for (const choice of choices) {
        for (const keyboard of [true, false])
            assert.equal(
                visits.filter((v) => v.choice === choice && v.keyboard === keyboard).length,
                2,
                `incomplete ${choice} ${keyboard ? "keyboard" : "mouse"} coverage`,
            );
    }
    assert.deepEqual(
        visits,
        order.map((index, i) => ({
            choice: choices[index],
            keyboard: visits[i].keyboard,
            remounted: i === 1 || i === 4,
            drawer: index === 2,
            refocused: index === 2,
        })),
    );
}

export function validateWindow({ status, stdout }, spec, allowFailure) {
    assert(!stdout.includes('{"phase":"ownership-lost"'), "official window ownership lost");
    assert(!windowErrors(stdout).length, "window failure or incomplete cleanup");
    const lines = stdout.split("\n").filter((s) => s.startsWith('{"phase":"result"'));
    assert.equal(lines.length, 1, "missing or duplicate isolated-window evidence");
    const { value } = JSON.parse(lines[0]);
    assert(
        !allowFailure || spec.localeFixture === undefined,
        "a language fixture cannot diagnose product compatibility",
    );
    assert.match(spec.nonce, /^[0-9a-f-]{36}$/);
    assert.match(spec.version, /^\d+\.\d+\.\d+$/);
    assert.equal(value.nonce, spec.nonce);
    assert.equal(value.version, spec.version);
    checkFactories(value.factories, spec.roles);
    const released = { tasks: 0, boards: 0, host: false, commands: false, owners: 0 };
    assert.deepEqual(
        value.lifecycle,
        { initial: released, active: value.state.commands ? 1 : 0, final: released },
        "unverified registration or cleanup",
    );
    if (status === 3 && allowFailure) verifyRegression(value);
    else {
        assert.equal(status, 0);
        assert.equal(value.status, "pass");
        assert.deepEqual(value.state, { rows: choices, mode: "work", commands: true });
        continuity(value.continuity);
    }
    verifyWindowReceipts(stdout, value, spec);
    return value;
}

export function checkedWindow({ status, stdout }, spec, allowFailure) {
    const check = (log) => validateWindow({ status, stdout: log }, spec, allowFailure);
    const evidence = check(stdout);
    const controls = negativeControls(stdout, evidence.status === "pass", check);
    return { evidence, controls };
}

export function failedWindow(dir, step) {
    if (step?.exitCode !== 3 || step.status !== "failed" || step.signal) return;
    const { name } = step;
    if (!/^(after|installed)-(reference|candidate|rpm-\d+-\d+-\d+)$/.test(name)) return;
    try {
        const spec = json(join(dir, `${name}.case.json`));
        const stdout = readFileSync(join(dir, "logs", `${name}.log`), "utf8");
        const { evidence, controls } = checkedWindow({ stdout, status: 3 }, spec, true);
        const { version, state, status } = evidence;
        return { name, version, state, status, controls };
    } catch (error) {
        return { name, unverified: describeError(error) };
    }
}

export function qualifyWindow(run, context, product, phase, side) {
    assert.equal(run.record.localePolicy, localePolicy);
    const proof = exercise(run, context, product, phase, side);
    if (proof.status === "pass") exercise(run, context, product, `${phase}-zh`, side);
    return proof;
}

export function exercise(run, context, product, phase, side) {
    const { apps, tools, roles } = context;
    const name = `${phase}-${side}`;
    const allowFailure =
        phase === "published" ||
        (side === "candidate"
            ? ["before", "selected"].includes(phase)
            : phase === "before" &&
              run.record.variants?.[side]?.access.status === "launcher-blocked");
    const expected = expectedBuild(run.record, side);
    const spec = {
        nonce: randomUUID(),
        ...language(phase),
        version: expected.version,
        rpm: runtimeRpm(rpmFor(run.record, side)),
        rpc: rpcFor(run.record, side),
        roles: roles[side],
    };
    const file = join(run.dir, `${name}.case.json`);
    save(file, spec);
    trialBeforeWindow(run, context, product, phase, side);
    verifyAssets(apps[side], expected);
    const result = run.command(
        name,
        tools,
        "/usr/bin/bash",
        ["acceptance/live/compatibility/window.sh", apps[side], product, file, join(run.dir, name)],
        { seconds: 150, accept: allowFailure ? [0, 3] : [0] },
    );
    return run.step(`${name}-proof`, () => {
        const { evidence, controls } = checkedWindow(result, spec, allowFailure);
        run.record.negativeChecks ??= {};
        run.record.negativeChecks[name] = controls;
        run.record.windows ??= {};
        run.record.windows[name] = {
            version: spec.version,
            ...language(phase),
            status: evidence.status,
            state: evidence.state,
            lifecycle: evidence.lifecycle,
            continuity: evidence.continuity,
        };
        return evidence;
    });
}
