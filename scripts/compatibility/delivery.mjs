import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { qualifyWindow } from "./checks.mjs";
import { json, save } from "./evidence.mjs";
import { verifyGateScope } from "./gate-scope.mjs";
import { repeatVariants } from "./matrix.mjs";
import { fileHash } from "./official.mjs";
import { candidateVersion, snapshotArgument } from "./origin.mjs";
import { git, regular } from "./workspace.mjs";

const platforms = ["linux-x86_64", "macos-arm64", "windows-x64"];

export function validateGate(gate) {
    assert.equal(gate.releaseReady, false);
    assert(!gate.error);
    assert.deepEqual(gate.errors, []);
    assert.deepEqual(gate.archiveErrors, {});
    assert.deepEqual(Object.keys(gate.archives).sort(), platforms);
    const automated = Object.values(gate.automated);
    assert(automated.length && automated.every((result) => result === "pass"));
    assert(gate.checks.length && gate.installations.length === 3);
    assert.deepEqual(gate.installations.map((x) => x.platform).sort(), platforms);
    assert(gate.installations.every((x) => x.mode === "official-window"));
    for (const archive of Object.values(gate.archives)) {
        const issues = Object.values(archive.deliveryChecks);
        assert(issues.length > 0 && issues.every((issue) => issue === ""));
    }
    assert([...gate.checks, ...gate.installations].every((x) => x.status === "pending"));
    return {
        releaseReady: false,
        automated: automated.length,
        checksPending: gate.checks.length,
        installationPlatformsPending: gate.installations.length,
    };
}

function matchArchives(run, source, directory, manifest, gate) {
    const flags = platforms.flatMap((platform) => [
        "--archive",
        `${platform}=${join(directory, `session-board-${manifest.version}-${platform}.tar.gz`)}`,
    ]);
    const { stdout } = run.command("compare-tested-runtime", source, "python3", [
        "-B",
        "acceptance/release_gate.py",
        "--identify",
        ...flags,
    ]);
    const observed = JSON.parse(stdout);
    assert.deepEqual(observed.archiveErrors, {});
    assert.deepEqual(
        observed.candidate,
        manifest.candidate,
        "rebuild differs from independently tested source/runtime",
    );
    assert.deepEqual(observed.archives, gate.archives);
    for (const platform of platforms) {
        const raw = observed.archives[platform];
        const file = `session-board-${manifest.version}-${platform}.tar.gz`;
        assert.deepEqual(manifest.archives[platform], { ...raw, file });
        assert(!Object.values(raw.deliveryChecks).some(Boolean));
        assert.equal(raw.version, manifest.version);
        assert.equal(fileHash(join(directory, file)), raw.archiveSha256);
    }
    save(join(run.dir, "archive-comparison.json"), observed);
}

export function validatePackage(directory, record) {
    const manifest = json(join(directory, "candidate.json"));
    const gate = json(join(directory, "release-gate.json"));
    const provenance = record.preparation ?? record.repair;
    assert.equal(manifest.baseline, record.baseline);
    assert.equal(manifest.taskId, provenance.taskId);
    assert.equal(manifest.tree, provenance.tree);
    assert.equal(manifest.patchSha256, provenance.patchSha256);
    assert.equal(manifest.sourceSha256, provenance.sourceSha256);
    assert.equal(manifest.version, basename(directory));
    assert.equal(manifest.buildLogSha256, fileHash(join(directory, "build.log")));
    assert.equal(manifest.automatedReportSha256, fileHash(join(directory, "release-gate.json")));
    assert.deepEqual(manifest.candidate, gate.candidate);
    const checks = [
        "dependencies",
        "lint",
        "node-and-build",
        "public-tests",
        "release-gate-tests",
        ...platforms.map((p) => `package:${p}`),
        "automated-gate",
    ];
    for (const name of checks) assert.equal(manifest.checks[name], "pass");
    const status = validateGate(gate);
    verifyGateScope(gate);
    return { manifest, gate, status };
}

function packageTree(run, context, source) {
    const { record } = run;
    const { taskId, baseline } = record;
    const script = join(context.tools, "scripts/compatibility/snapshot.py");
    const delivery = join(context.temp, "packages");
    git(source, "diff", "--quiet", "--");
    run.command(
        "candidate-gates",
        source,
        "python3",
        ["-B", script, baseline, snapshotArgument(record), taskId, delivery],
        { seconds: 1200 },
    );
    const version = candidateVersion(record);
    const directory = join(delivery, version);
    const { manifest, gate, status } = run.step("candidate-identity", () =>
        validatePackage(directory, record),
    );
    matchArchives(run, source, directory, manifest, gate);
    record.gate = { ...status, checksMs: manifest.durationMs };
    return { directory, version, linux: manifest.archives["linux-x86_64"] };
}

function installationCommands(run, context, unpacked, version) {
    const home = mkdtempSync(join(context.temp, "isolated-install-"));
    const release = fileHash(join(unpacked, "release.json"));
    const script = join(context.tools, "scripts/compatibility/install.mjs");
    const env = {
        HOME: home,
        XDG_DATA_HOME: join(home, "data"),
        XDG_STATE_HOME: join(home, "state"),
        PATH: "/usr/bin:/bin",
        LANG: "C.UTF-8",
    };
    function launcher(action) {
        const { stdout } = run.command(
            `isolated-${action}`,
            unpacked,
            process.execPath,
            [script, action, version, release],
            { env },
        );
        const receipt = JSON.parse(stdout);
        assert.equal(receipt.action, action);
        assert.equal(receipt.release, release);
        assert.equal(receipt.version, version);
        assert.equal(receipt.build, run.record.host);
        assert.equal(
            receipt.installed,
            join(env.XDG_DATA_HOME, "codex-enhancer/official/state/releases", release),
        );
        return receipt;
    }
    return { launcher, env, release };
}

function preservePrimary(error, cleanup) {
    try {
        cleanup();
    } catch (secondary) {
        throw new AggregateError(
            [error, secondary],
            `${error.message}；另有清理失败：${secondary.message}`,
            { cause: error },
        );
    }
    throw error;
}

export function withCleanup(action, cleanup) {
    let result;
    try {
        result = action();
    } catch (error) {
        return preservePrimary(error, cleanup);
    }
    cleanup();
    return result;
}

function testInstallation(run, context, unpacked, version) {
    const { launcher, env, release } = installationCommands(run, context, unpacked, version);
    const receipt = launcher("install");
    withCleanup(
        () => {
            run.command(
                "installed-detect",
                receipt.installed,
                process.execPath,
                ["dist/bin/codex-enhancer.js", "detect"],
                { env },
            );
            qualifyWindow(run, context, receipt.installed, "installed", "candidate");
            qualifyWindow(run, context, receipt.installed, "installed", "reference");
            repeatVariants(run, context, receipt.installed, "installed");
        },
        () => assert.deepEqual(launcher("uninstall"), { ...receipt, action: "uninstall" }),
    );
    return {
        release,
        files: receipt.files,
        desktopSha256: receipt.desktopSha256,
        launcherRemoved: true,
    };
}

function prepareCandidate(run, context, source) {
    const { version, directory, linux } = packageTree(run, context, source);
    const archive = join(directory, linux.file);
    const stage = mkdtempSync(join(context.temp, "unpack-"));
    run.command("extract-archive", stage, "/usr/bin/tar", ["-xzf", archive, "--no-same-owner"]);
    const unpacked = join(stage, `session-board-${version}-linux-x86_64`);
    const installation = testInstallation(run, context, unpacked, version);
    assert.equal(fileHash(archive), linux.archiveSha256);
    return () => {
        validatePackage(directory, run.record);
        assert.equal(fileHash(archive), linux.archiveSha256);
        mkdirSync(join(run.dir, "delivery"), { mode: 0o700 });
        const target = join(run.dir, "delivery", version);
        renameSync(directory, target);
        return {
            path: join(target, linux.file),
            version,
            sha256: linux.archiveSha256,
            runtimeSha256: linux.runtimeSha256,
            installation,
        };
    };
}

export function retainBuildLog(run, temp) {
    const id = candidateVersion(run.record);
    assert.match(id, /^\d+\.\d+\.\d+-p1\.[a-f0-9]{12}$/);
    const packages = join(temp, "packages");
    for (const name of ["build.log", "release-gate.json"]) {
        const file = [join(packages, name), join(packages, id, name)].find(existsSync);
        if (!file) continue;
        regular(file);
        save(join(run.dir, "logs", `failed-${name}`), readFileSync(file));
    }
}

export function packageCandidate(run, context, source) {
    try {
        return prepareCandidate(run, context, source);
    } catch (error) {
        return preservePrimary(error, () => retainBuildLog(run, context.temp));
    }
}
