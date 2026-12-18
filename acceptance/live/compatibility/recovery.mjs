import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { audit } from "../../../scripts/compatibility/audit.mjs";
import { build, exercise } from "../../../scripts/compatibility/checks.mjs";
import { begin, json, save } from "../../../scripts/compatibility/evidence.mjs";
import {
    fileHash,
    launchers,
    selectedRuntime,
    verifyAssets,
} from "../../../scripts/compatibility/official.mjs";
import { checkout, git, head } from "../../../scripts/compatibility/workspace.mjs";

const root = resolve(import.meta.dirname, "../../..");
const [dir, sha256, state] = process.argv.slice(2);
assert(dir && state, "recovery.mjs RUN_DIR REPORT_SHA256 NEW_STATE");
assert.match(sha256, /^[a-f0-9]{64}$/);

function prepare(run, temp) {
    const receipt = audit(root, resolve(dir), sha256);
    assert.equal(receipt.verifiedRecord, "pending");
    assert.equal(receipt.engineeringReview, "historical-only", "use the pinned controller");
    const input = json(join(resolve(dir), "report.json"));
    assert(input.historical, "recovery uses a historical regression, not a delivery baseline");
    assert(!input.lab, "recovery requires the current installed official host");
    assert.equal(input.access.installed.status, "admitted");
    const tools = checkout(root, join(temp, "tools"), head(root)).dir;
    const broken = checkout(root, join(temp, "broken"), input.baseline).dir;
    build(run, tools, "controller");
    build(run, broken, "unadapted");
    const selected = selectedRuntime(tools, input);
    assert.deepEqual(launchers(tools, input.official), input.access);
    const { candidate } = input;
    const unpacked = join(temp, `session-board-${candidate.version}-linux-x86_64`);
    assert.equal(fileHash(candidate.path), candidate.sha256);
    run.command("extract", temp, "/usr/bin/tar", ["-xzf", candidate.path, "--no-same-owner"]);
    assert.equal(fileHash(join(unpacked, "release.json")), candidate.installation.release);
    const failed = controlArchive(run, broken, temp, input.version);
    const roles = json(join(resolve(dir), "analysis.json")).roles;
    Object.assign(run.record, {
        scope: "isolated-recovery",
        receipt,
        access: input.access,
        official: input.official,
        rpc: input.rpc,
    });
    return {
        tools,
        roles,
        apps: { candidate: "/usr/lib/chatgpt" },
        input,
        selected,
        unpacked,
        failed,
    };
}

function controlArchive(run, broken, temp, version) {
    run.command("package-unadapted", broken, process.execPath, [
        "dist/bin/codex-enhancer.js",
        "package",
        version,
        temp,
        "linux-x86_64",
    ]);
    const failed = `session-board-${version}-linux-x86_64`;
    run.command("extract-unadapted", temp, "/usr/bin/tar", [
        "-xzf",
        join(temp, `${failed}.tar.gz`),
        "--no-same-owner",
    ]);
    return join(temp, failed);
}

function deployment(run, context, temp) {
    const home = mkdtempSync(join(temp, "isolated-recovery-"));
    const env = {
        HOME: home,
        XDG_DATA_HOME: join(home, "data"),
        XDG_STATE_HOME: join(home, "state"),
        PATH: "/usr/bin:/bin",
        LANG: "C.UTF-8",
    };
    const script = join(context.tools, "acceptance/live/compatibility/recovery-store.mjs");
    let expected = "empty";
    return (label, action, source) => {
        const release = fileHash(join(source, "release.json"));
        const { stdout } = run.command(
            label,
            context.tools,
            process.execPath,
            [script, action, source, release, expected],
            { env },
        );
        const observed = JSON.parse(stdout);
        assert.equal(observed.action, action);
        assert.equal(observed.release, release);
        assert.equal(observed.build, context.input.host);
        assert.equal(
            observed.installed,
            join(env.XDG_DATA_HOME, "codex-enhancer/official/state/releases", release),
        );
        expected = release;
        return observed;
    };
}

function rehearse(run, temp, context) {
    const { input, selected, unpacked, failed, tools } = context;
    const deploy = deployment(run, context, temp);
    const before = deploy("known-good", "select", selected);
    exercise(run, context, before.installed, "known-good", "candidate");
    const next = deploy("adopt", "select", unpacked);
    assert.notEqual(before.release, next.release);
    exercise(run, context, next.installed, "adopted", "candidate");
    assert.equal(deploy("corrupt", "damage", unpacked).detected, "invalid-runtime");
    const after = deploy("restore", "select", selected);
    assert.deepEqual(after, before);
    exercise(run, context, after.installed, "restored", "candidate");
    const incompatible = deploy("unadapted", "select", failed);
    const proof = exercise(run, context, incompatible.installed, "before", "candidate");
    assert.equal(proof.status, "mode-regression");
    assert.equal(deploy("disable", "disable", failed).removed, true);
    verifyAssets(context.apps.candidate, input.access.candidate.expected);
    const { stdout } = run.command(
        "stock",
        tools,
        "/usr/bin/bash",
        ["acceptance/live/compatibility/stock-window.sh"],
        { seconds: 60 },
    );
    assert(stdout.includes("official-only: visible; no debug flags or debugging port file"));
    assert.deepEqual(launchers(tools, input.official), input.access);
    assert.equal(fileHash(input.candidate.path), input.candidate.sha256);
    return { before, next, after, disabled: incompatible.release, stockWindow: true };
}

git(root, "diff", "--quiet", "HEAD", "--");
const run = begin(state);
const temp = mkdtempSync(join(run.root, ".recovery-"));
try {
    const context = prepare(run, temp);
    run.record.restoration = rehearse(run, temp, context);
    assert.deepEqual(audit(root, resolve(dir), sha256), run.record.receipt);
    run.record.status = "PASS";
} catch (error) {
    run.record.status = "FAIL";
    run.record.reason = error.stack;
    console.error(error.stack);
    process.exitCode = 2;
} finally {
    const file = join(run.dir, "recovery.json");
    save(file, run.record);
    console.log(file);
    rmSync(temp, { recursive: true, force: true, maxRetries: 2 });
}
