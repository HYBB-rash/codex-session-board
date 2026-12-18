import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { supplemental } from "./decision.mts";
import { json } from "./evidence.mjs";
import { requiredCases, requireLanguage } from "./languages.mjs";
import { snapshotArgument } from "./origin.mjs";
import { publishedSides } from "./publication.mjs";
import { rpmFor } from "./qualification.mjs";
import { regular } from "./workspace.mjs";

export function observationExit(record, name) {
    const status = record.windows?.[name]?.status;
    if (name.startsWith("before-rpm-") && status === "menu-regression") {
        assert.equal(record.variants[name.slice(7)].access.status, "launcher-blocked");
        return 3;
    }
    if (
        !["before-candidate", "selected-candidate", "published-candidate"].includes(name) &&
        !/^published-(reference|rpm-\d+-\d+-\d+)$/.test(name)
    )
        return 0;
    return ["mode-regression", "menu-regression", "menu-commands-regression"].includes(status)
        ? 3
        : 0;
}

function checkCommand(dir, step, [program, ...prefix], exitCode) {
    const { name, args, log, signal } = step;
    if (program === "npm") {
        assert.equal(step.program, "npm", name);
        assert.deepEqual(args, prefix, name);
    } else {
        assert.equal(basename(step.program), program, name);
        assert.deepEqual(
            args.slice(0, prefix.length).map((arg) => basename(arg)),
            prefix,
            name,
        );
    }
    assert.equal(signal, null, name);
    assert.equal(step.exitCode, exitCode, name);
    assert.equal(log, `logs/${name}.log`);
    const file = join(dir, log);
    assert(regular(file).size > 0, `empty execution log: ${name}`);
    if (name !== "extract-archive")
        assert(readFileSync(file, "utf8").trim(), `empty execution log: ${name}`);
}

const dependencies = ["npm", "ci", "--no-fund", "--no-audit", "--prefer-offline"];

export function verifyStages(dir, record, final) {
    let cursor = 0;
    function requireStep(name, command, exitCode = 0) {
        const step = record.steps[cursor++];
        assert.equal(step?.name, name, `missing or unexpected stage at ${name}`);
        assert.equal(step.status, "pass", name);
        assert(Number.isSafeInteger(step.durationMs) && step.durationMs >= 0, name);
        if (command) checkCommand(dir, step, command, exitCode);
        return step;
    }
    function build(phase) {
        requireStep(`${phase}-dependencies`, dependencies);
        requireStep(`${phase}-build`, ["npm", "run", "build"]);
    }
    function window(name, exitCode, command = ["bash", "window.sh"]) {
        for (const key of requiredCases(record, name)) {
            requireStep(key, command, exitCode);
            requireStep(`${key}-proof`);
        }
    }

    const repair = record.status === "pending";
    assert.equal(record.historical, record.baseline !== record.controller);
    const feed = record.feed ? ["signed-feed", "fetch-package"] : [];
    for (const name of ["pin", ...feed, "rpm-verification"]) requireStep(name);
    if (record.published) requireStep("published-identity");
    requireStep("snapshot");
    build("baseline");
    requireStep("launcher-admission");
    if (record.access.installed.status !== "not-installed") requireStep("desktop-handoff");
    requireStep("extract-reference");
    if (record.lab) requireStep("private-rpm");
    requireStep("build-digests");
    if (record.historical) build("controller");
    for (const side of ["reference", "candidate"])
        requireStep(`index-${side}`, ["node", "composer-build.mjs", "index"]);
    requireStep("mode-evidence");
    window("before-reference");
    window("before-candidate", observationExit(record, "before-candidate"));
    observedRuntimes(record, requireStep, window);
    if (record.collection) variantStages(record, requireStep, window);
    if (record.preparation) {
        requireStep("prepare-source");
        requireStep("typecheck", ["npm", "run", "typecheck"]);
        verifyDelivery(record, requireStep, window);
    } else if (repair) verifyRepair(record, { requireStep, build, window });
    requireStep("confirm-inputs");
    if (repair) requireStep("hold-for-review");
    if (final) {
        requireStep("audit-evidence");
        requireStep("cleanup-workspace");
        if (repair) requireStep("seal-qualification");
    }
    assert.equal(cursor, record.steps.length, "unexpected maintenance stages");
}

function observedRuntimes(record, requireStep, window) {
    if (record.published?.status === "admitted") {
        requireStep("published-runtime");
        window("published-candidate", observationExit(record, "published-candidate"));
    }
    if (record.access.installed.status === "admitted") {
        const { release } = record.access.installed;
        assert.match(release, /^[a-f0-9]{64}$/);
        requireStep("selected-runtime");
        window("selected-candidate", observationExit(record, "selected-candidate"), [
            "bash",
            "window.sh",
            "chatgpt",
            release,
        ]);
    }
}

function variantStages(record, requireStep, window) {
    requireStep("signed-set");
    const sides = Object.keys(record.variants);
    for (const side of sides) {
        requireStep(`install-${side}`);
        requireStep(`index-${side}`, ["node", "composer-build.mjs", "index"]);
        requireStep(`evidence-${side}`);
        window(`before-${side}`, observationExit(record, `before-${side}`));
    }
    if (record.published && supplemental(record).length) {
        requireStep("published-set");
        for (const side of publishedSides(record))
            window(`published-${side}`, observationExit(record, `published-${side}`));
    }
    if (sides.length) requireStep("review-set");
}

function verifyRepair(record, { requireStep, build, window }) {
    requireStep("diagnose-regression");
    if (record.repair?.method === "codex") requireStep("corroborate-adapter");
    requireStep("claim-task");
    assert([0, 1, 2].includes(record.agentCalls));
    for (let i = 1; i <= record.agentCalls; i++) {
        const step = requireStep(`agent-${i}`);
        assert.equal(step.transient, i !== record.agentCalls);
    }
    requireStep("audit-edits");
    requireStep("clean-patch-replay");
    build("verification");
    window("after-candidate");
    window("after-reference");
    for (const side of Object.keys(record.variants ?? {})) window(`after-${side}`);
    requireStep("typecheck", ["npm", "run", "typecheck"]);
    verifyDelivery(record, requireStep, window);
}

function verifyDelivery(record, requireStep, window) {
    requireStep("candidate-gates", [
        "python3",
        "-B",
        "snapshot.py",
        record.baseline,
        snapshotArgument(record),
        record.taskId,
    ]);
    requireStep("candidate-identity");
    requireStep("compare-tested-runtime", ["python3", "-B", "release_gate.py", "--identify"]);
    requireStep("extract-archive", ["tar", "-xzf", basename(record.candidate.path)]);
    requireStep("isolated-install", ["node", "install.mjs", "install", record.candidate.version]);
    requireStep("installed-detect", ["node", "codex-enhancer.js", "detect"]);
    window("installed-candidate");
    window("installed-reference");
    for (const side of Object.keys(record.variants ?? {})) window(`installed-${side}`);
    requireStep("isolated-uninstall", [
        "node",
        "install.mjs",
        "uninstall",
        record.candidate.version,
    ]);
}

export function verifyPackageCommands(record) {
    if (record.status !== "pending") return;
    const steps = new Map(record.steps.map((s) => [s.name, s]));
    const work = dirname(steps.get("before-reference").args[2]);
    const tool = join(
        work,
        record.historical ? "tools" : "product",
        "scripts/compatibility/snapshot.py",
    );
    const output = join(work, "packages");
    const { version } = record.candidate;
    const archive = (platform) =>
        join(output, version, `session-board-${version}-${platform}.tar.gz`);
    function command(name, program, args) {
        const step = steps.get(name);
        assert.equal(step.program, program, name);
        assert.deepEqual(step.args, args, name);
    }
    command("candidate-gates", "python3", [
        "-B",
        tool,
        record.baseline,
        snapshotArgument(record),
        record.taskId,
        output,
    ]);
    const archives = ["linux-x86_64", "macos-arm64", "windows-x64"].flatMap((p) => [
        "--archive",
        `${p}=${archive(p)}`,
    ]);
    command("compare-tested-runtime", "python3", [
        "-B",
        "acceptance/release_gate.py",
        "--identify",
        ...archives,
    ]);
    command("extract-archive", "/usr/bin/tar", [
        "-xzf",
        archive("linux-x86_64"),
        "--no-same-owner",
    ]);
}

function indexedHosts(dir, record, work, command) {
    const hosts = {
        reference: join(work, "rpm/usr/lib/chatgpt"),
        candidate: record.lab ? join(work, "trial/usr/lib/chatgpt") : "/usr/lib/chatgpt",
    };
    for (const side of Object.keys(record.variants ?? {})) {
        assert.match(side, /^rpm-\d+-\d+-\d+$/);
        hosts[side] = join(work, side, "usr/lib/chatgpt");
    }
    for (const [side, app] of Object.entries(hosts)) {
        const out = join(dir, "indexes", side);
        const { build } = json(join(out, "index.json"));
        const resources = join(app, "resources");
        assert.equal(build.resources, resources);
        assert.equal(build.version, rpmFor(record, side).version);
        command(`index-${side}`, [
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
        ]);
    }
    return hosts;
}

function installedPath(dir, record, work, command) {
    const {
        version,
        installation: { release },
    } = record.candidate;
    assert.match(release, /^[a-f0-9]{64}$/);
    const tool = join(
        work,
        record.historical ? "tools" : "product",
        "scripts/compatibility/install.mjs",
    );
    for (const action of ["install", "uninstall"])
        command(`isolated-${action}`, [tool, action, version, release]);
    command("installed-detect", ["dist/bin/codex-enhancer.js", "detect"]);
    const receipt = json(join(dir, "logs/isolated-install.log"));
    assert.equal(receipt.release, release);
    assert.equal(receipt.version, version);
    const detected = json(join(dir, "logs/installed-detect.log"));
    const home = dirname(dirname(detected.dataDir));
    assert.equal(detected.dataDir, join(home, ".config/Codex"));
    assert.equal(dirname(home), work);
    assert.match(basename(home), /^isolated-install-[a-zA-Z0-9]{6}$/);
    assert.equal(
        receipt.installed,
        join(home, "data/codex-enhancer/official/state/releases", release),
    );
    return receipt.installed;
}

function verifyWindowCase(file, record, name, side, nonces) {
    const spec = json(file);
    if (record.localePolicy) requireLanguage(spec, name.slice(0, -side.length - 1));
    const { version, nonce } = spec;
    assert.equal(version, rpmFor(record, side).version, name);
    assert.equal(version, record.windows[name].version, name);
    assert.match(nonce, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert(!nonces.has(nonce), `duplicate window nonce: ${name}`);
    nonces.add(nonce);
}

function selectedPath(step, { release }) {
    assert.match(release, /^[a-f0-9]{64}$/);
    const path = step.args[2];
    assert.equal(resolve(path), path);
    assert(path.endsWith(`/codex-enhancer/official/state/releases/${release}`));
    return path;
}

export function verifyWindowInputs(dir, record) {
    const steps = new Map(record.steps.map((s) => [s.name, s]));
    const node = steps.get("index-reference").program;
    assert.equal(basename(node), "node");
    function command(name, args, program = node) {
        const step = steps.get(name);
        assert.equal(step.program, program, name);
        assert.deepEqual(step.args, args, name);
    }
    const work = dirname(steps.get("before-reference").args[2]);
    assert.equal(dirname(work), dirname(dirname(dir)));
    assert.match(basename(work), /^\.work-[a-zA-Z0-9]{6}$/);
    const hosts = indexedHosts(dir, record, work, command);
    const nonces = new Set();
    function window(phase, side, runtime) {
        for (const name of requiredCases(record, `${phase}-${side}`)) check(name, side, runtime);
    }
    function check(name, side, runtime) {
        const file = join(dir, `${name}.case.json`);
        command(
            name,
            [
                "acceptance/live/compatibility/window.sh",
                hosts[side],
                runtime,
                file,
                join(dir, name),
            ],
            "/usr/bin/bash",
        );
        verifyWindowCase(file, record, name, side, nonces);
    }
    const both = (phase, runtime) => {
        for (const side of Object.keys(hosts)) window(phase, side, runtime);
    };
    both("before", join(work, "product"));
    if (record.published?.status === "admitted")
        window("published", "candidate", join(work, "published"));
    for (const side of publishedSides(record)) window("published", side, join(work, "published"));
    if (record.status === "pending") {
        if (!record.preparation) both("after", join(work, "verification"));
        both("installed", installedPath(dir, record, work, command));
    }
    if (record.access.installed.status === "admitted") {
        const path = selectedPath(steps.get("selected-candidate"), record.access.installed);
        window("selected", "candidate", path);
    }
    assert.equal(Object.keys(record.windows).length, nonces.size, "unexpected window evidence");
}
