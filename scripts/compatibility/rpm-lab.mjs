import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { constants, copyFileSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { save } from "./evidence.mjs";
import { checkTree, signedInventory } from "./inventory.mjs";
import { fileHash, packageIdentity, rpmQuery } from "./official.mjs";
import { experiment } from "./qualification.mjs";
import { env, transactionArgs } from "./rpm-namespace.mjs";

const database = "usr/lib/sysimage/rpm/rpmdb.sqlite";
const snapshot = `
import sqlite3, sys
with sqlite3.connect("file:/${database}?mode=ro",uri=True) as origin, sqlite3.connect(sys.argv[1]) as target:
    origin.backup(target)
`;

const shell = `
set -euo pipefail
test "$UID" = 0
[[ $(xargs </proc/self/uid_map) == "0 $1 1" ]]
[[ $(awk '/^CapEff:/{print $2}' /proc/self/status) == 0000000000040000 ]]
[[ $(stat -c %u /usr) != 0 && $(stat -c %u /trial) == 0 ]]
[[ $(rpm --root /trial -q chatgpt) == "$2" ]]
rpmkeys --root /trial --checksig -v /input.rpm
if [[ $3 == --reference ]]; then
    [[ -f /trial/usr/lib/sysimage/rpm/rpmdb.sqlite && -w /trial/usr/lib/sysimage/rpm/rpmdb.sqlite ]]
    rpm --root /trial --noscripts --notriggers --justdb -e chatgpt
    rpm --root /trial --noscripts --notriggers --install /input.rpm
else
    rpm --root /trial --noscripts --notriggers "$3" /input.rpm
fi
verified=$(rpm --root /trial -V --noscripts chatgpt)
test -z "$verified"
printf 'verified-rpm\\n'
rpm --root /trial -q --qf "$4" chatgpt
for path in ChatGPT codex-launcher resources/{codex,app.asar,webview.asar,linux-package-metadata.json,owl-electron-app.json} version; do
    rpm --root /trial -qf --qf '%{NEVRA}\\n' "/usr/lib/chatgpt/$path"
done
`;

function transaction(root, file, official, action, log) {
    const uid = process.getuid();
    assert(uid > 0 && ["reference", "upgrade", "reinstall"].includes(action));
    mkdirSync(root, { mode: 0o700 });
    assert.equal(realpathSync(root), root);
    mkdirSync(join(root, "usr/lib/sysimage/rpm"), { recursive: true });
    execFileSync("/usr/bin/python3", ["-IB", "-c", snapshot, join(root, database)], {
        env,
        timeout: 30000,
        stdio: "pipe",
    });
    const args = [
        ...transactionArgs(root, file),
        "/usr/bin/bash",
        "-c",
        shell,
        "rpm-lab",
        String(uid),
        official.installed.name,
        `--${action}`,
        rpmQuery,
    ];
    const { status, signal, stdout, stderr, error } = spawnSync("/usr/bin/bwrap", args, {
        env,
        encoding: "utf8",
        timeout: 180000,
        stdio: "pipe",
        maxBuffer: 4 * 1024 * 1024,
    });
    save(log, stdout ?? "");
    if (stderr) save(`${log}.stderr`, stderr);
    if (error) throw error;
    assert(
        !signal && status === 0,
        `private RPM transaction failed: ${signal ?? status}; see ${log}`,
    );
    return stdout;
}

function verifyTransaction(candidate, output) {
    const [proof, rest, ...extra] = output.trimEnd().split("\nverified-rpm\n");
    assert.equal(extra.length, 0);
    const [line, ...owners] = rest.split("\n");
    const { checks, rpmSha256, ...identity } = candidate;
    assert(checks && rpmSha256);
    assert.deepEqual(packageIdentity(line, proof), identity, "unexpected trial RPM");
    assert.deepEqual(owners, Array(8).fill(candidate.name), "wrong installed file owner");
}

export function labReceipt(record, inventory, output) {
    const { candidate } = record.official;
    const action = experiment(record.official, record.access);
    assert(action && record.targetFile);
    verifyTransaction(candidate, output);
    const { expected } = inventory.receipt;
    assert.equal(expected.version, candidate.version);
    for (const key of ["candidate", "installed"]) {
        const entry = record.access[key];
        if (entry.status === "admitted")
            assert.deepEqual(expected, entry.expected, "registered build changed");
    }
    return {
        ...inventory.receipt,
        action,
        mode: "private-rpm-root",
        launcherGranted: false,
        owner: candidate.name,
        verified: true,
    };
}

function receiptPath(dir) {
    return join(dir, "logs/private-rpm.log");
}

function installRoot(run, temp, action) {
    const { record } = run;
    const reference = action === "reference";
    const key = reference ? "reference" : "candidate";
    const identity = record.official[key];
    const pkg = reference ? record.referenceFile : record.targetFile;
    const folder = reference ? "rpm" : "trial";
    const log = reference ? join(run.dir, "logs/reference-rpm.log") : receiptPath(run.dir);
    const expected = reference ? record.access.reference.expected : undefined;
    if (reference) assert.equal(record.access.reference.status, "admitted");
    return installPackage(temp, record.official, { folder, log, action, pkg, identity, expected });
}

function installPackage(temp, official, { folder, log, action, pkg, identity, expected }) {
    const rpm = join(temp, `${folder}.rpm`);
    copyFileSync(pkg, rpm, constants.COPYFILE_EXCL);
    const inventory = signedInventory(rpm, identity);
    if (expected) assert.deepEqual(inventory.receipt.expected, expected);
    const root = join(temp, folder);
    const output = transaction(root, rpm, official, action, log);
    assert.equal(fileHash(rpm), identity.rpmSha256);
    const app = join(root, "usr/lib/chatgpt");
    checkTree(app, inventory);
    return { root, app, inventory, output };
}

export function installReference(run, temp) {
    const { root, app, inventory, output } = installRoot(run, temp, "reference");
    verifyTransaction(run.record.official.reference, output);
    run.record.referenceInstallation = inventory.receipt;
    return { root, app, inventory };
}

export function installTrial(run, temp) {
    const { record } = run;
    const action = experiment(record.official, record.access);
    assert(action);
    const { root, app, inventory, output } = installRoot(run, temp, action);
    record.lab = labReceipt(record, inventory, output);
    return { root, app, inventory };
}

export function verifyTrial(dir, record) {
    const reference = signedInventory(record.referenceFile, record.official.reference);
    assert.deepEqual(record.referenceInstallation, reference.receipt);
    assert.deepEqual(reference.receipt.expected, record.access.reference.expected);
    verifyTransaction(
        record.official.reference,
        readFileSync(join(dir, "logs/reference-rpm.log"), "utf8"),
    );
    const action = experiment(record.official, record.access);
    if (!action) return assert.equal(record.lab, undefined);
    const input = signedInventory(record.targetFile, record.official.candidate);
    const receipt = labReceipt(record, input, readFileSync(receiptPath(dir), "utf8"));
    assert.deepEqual(record.lab, receipt, "trial identity changed");
}

function additionalReceipt({ rpm, access }, inventory, output) {
    assert(["admitted", "launcher-blocked"].includes(access.status));
    verifyTransaction(rpm, output);
    const { expected } = inventory.receipt;
    assert.equal(expected.version, rpm.version);
    if (access.status === "admitted") assert.deepEqual(expected, access.expected);
    return {
        ...inventory.receipt,
        action: "reference",
        mode: "private-rpm-root",
        launcherGranted: false,
        owner: rpm.name,
        verified: true,
    };
}

function variantLog(dir, side) {
    assert.match(side, /^rpm-\d+-\d+-\d+$/);
    return join(dir, "logs", `${side}.log`);
}

export function installVariant(run, temp, side) {
    const row = run.record.variants[side];
    const { root, app, inventory, output } = installPackage(temp, run.record.official, {
        folder: side,
        log: variantLog(run.dir, side),
        action: "reference",
        pkg: row.file,
        identity: row.rpm,
        expected: row.access.expected,
    });
    row.lab = additionalReceipt(row, inventory, output);
    return { root, app, inventory };
}

export function verifyVariant(dir, record, side) {
    const row = record.variants[side];
    const inventory = signedInventory(row.file, row.rpm);
    const receipt = additionalReceipt(row, inventory, readFileSync(variantLog(dir, side), "utf8"));
    assert.deepEqual(row.lab, receipt, "earlier RPM identity changed");
}
