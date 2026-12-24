import assert from "node:assert/strict";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import test, { type TestContext } from "node:test";
import { readEntry, sha256File, withArchive } from "../asar.js";
import { SENTINEL } from "../constants.js";
import { createArchive } from "../test-support/archive.js";
import {
    archivePosition,
    commitArchive,
    prepareArchive,
    restagePreparedArchive,
    restoreArchive,
    upgradeNativeArchive,
    writeInstallationReceipt,
} from "./archive.js";
import { fileProof } from "./target.js";

function fixture(context: TestContext, loader = `/*${SENTINEL}*/\n`) {
    const directory = fs.mkdtempSync(path.join(tmpdir(), "enhancer-in-place-"));
    context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const transaction = {
        archive: path.join(directory, "app.asar"),
        backup: path.join(directory, "archive.backup"),
        staged: path.join(directory, ".staged"),
        receipt: path.join(directory, "installation.json"),
    };
    const entry = "main.js";
    createArchive(transaction.archive, [
        { path: "package.json", data: Buffer.from('{"main":"main.js"}') },
        { path: entry, data: Buffer.from("process.exit(0);\n") },
    ]);
    fs.chmodSync(transaction.archive, 0o640);
    fs.utimesSync(transaction.archive, 1000000, 1000000);
    const before = fileProof(transaction.archive);
    const proofs = prepareArchive(transaction, entry, before, loader);
    return { transaction, before, proofs, entry };
}

const linuxOnly = { skip: process.platform !== "linux" };

test(
    "an in-place archive can resume a prepared install and restore its original metadata",
    linuxOnly,
    (context) => {
        const { transaction, before, proofs, entry } = fixture(context);
        const stopped = context.mock.fn(() => {});
        writeInstallationReceipt(transaction.receipt, { ...proofs, phase: "prepared" });
        assert.equal(archivePosition(transaction, proofs), "original");
        assert.deepEqual(fileProof(transaction.backup), before);
        assert.equal(JSON.parse(fs.readFileSync(transaction.receipt, "utf8")).phase, "prepared");

        commitArchive(transaction, proofs, stopped);
        assert.equal(archivePosition(transaction, proofs), "patched");
        assert.equal(
            withArchive(transaction.archive, (archive) =>
                readEntry(archive, entry).includes(SENTINEL),
            ),
            true,
        );
        commitArchive(transaction, proofs, stopped);
        assert.equal(stopped.mock.callCount(), 1);

        restoreArchive(transaction, proofs, stopped);
        assert.deepEqual(fileProof(transaction.archive), before);
        assert.equal(archivePosition(transaction, proofs), "original");
        assert.equal(stopped.mock.callCount(), 2);
    },
);

test(
    "an interrupted native upgrade recognizes either archive and can restore the original",
    linuxOnly,
    (context) => {
        const { transaction, before, proofs } = fixture(context);
        const next = fixture(context, `/*${SENTINEL} native patch*/\n`);
        const pending = { ...proofs, nextPatched: next.proofs.patched };
        const stopped = () => {};
        commitArchive(transaction, proofs, stopped);
        assert.equal(archivePosition(transaction, pending), "patched");

        fs.renameSync(next.transaction.staged, transaction.archive);
        assert.equal(archivePosition(transaction, proofs), "unknown");
        assert.equal(archivePosition(transaction, pending), "patched");
        restoreArchive(transaction, pending, stopped);
        assert.deepEqual(fileProof(transaction.archive), before);
    },
);

test(
    "an in-place archive is unchanged if a write fails or the RPM replaces the target",
    linuxOnly,
    (context) => {
        const { transaction, before, proofs, entry } = fixture(context);
        const stopped = () => {};
        const rename = fs.renameSync;
        const failRename: typeof fs.renameSync = (first, second) => {
            if (second === transaction.archive) throw new Error("simulated write failure");
            rename(first, second);
        };
        const failure = context.mock.method(
            require("node:fs") as typeof fs,
            "renameSync",
            failRename,
        );
        assert.throws(() => commitArchive(transaction, proofs, stopped), /simulated write failure/);
        assert.deepEqual(fileProof(transaction.archive), before);
        failure.mock.restore();
        commitArchive(transaction, proofs, stopped);

        createArchive(transaction.archive, [
            { path: "package.json", data: Buffer.from('{"main":"main.js"}') },
            { path: entry, data: Buffer.from("process.exit(1);\n") },
        ]);
        const replaced = sha256File(transaction.archive);
        assert.equal(archivePosition(transaction, proofs), "unknown");
        assert.throws(() => restoreArchive(transaction, proofs, stopped), { issue: "preserved" });
        assert.equal(sha256File(transaction.archive), replaced);
        assert.deepEqual(fileProof(transaction.backup), before);
    },
);

test(
    "legacy in-place upgrades require verified stock and a stopped client before replacing once",
    linuxOnly,
    (context) => {
        const { transaction, before, proofs, entry } = fixture(
            context,
            `/*${SENTINEL}*/legacy();\n`,
        );
        commitArchive(transaction, proofs, () => {});
        const loader = `/*${SENTINEL}*/start();\n`;
        const installed = { ...proofs, entry };
        const upgrade = (verify: () => void) =>
            upgradeNativeArchive(transaction, installed, loader, verify);
        assert.throws(
            () =>
                upgrade(() => {
                    throw new Error("running");
                }),
            /running/,
        );
        assert.deepEqual(fileProof(transaction.archive), proofs.patched);
        const stopped = context.mock.fn(() => {});
        upgrade(stopped);
        const receipt = JSON.parse(fs.readFileSync(transaction.receipt, "utf8"));
        assert.deepEqual(receipt.patched, fileProof(transaction.archive));
        assert.equal(
            withArchive(transaction.archive, (archive) => readEntry(archive, entry).toString()),
            `${loader}process.exit(0);\n`,
        );
        upgradeNativeArchive(transaction, receipt, loader, stopped);
        assert.equal(stopped.mock.callCount(), 1);
        restoreArchive(transaction, receipt, () => {});
        assert.deepEqual(fileProof(transaction.archive), before);
    },
);

test(
    "a prepared legacy archive is restaged from verified stock even if its old stage vanished",
    linuxOnly,
    (context) => {
        const { transaction, before, proofs, entry } = fixture(
            context,
            `/*${SENTINEL}*/legacy();\n`,
        );
        fs.unlinkSync(transaction.staged);
        const installed = { ...proofs, entry, phase: "prepared" };
        const loader = `/*${SENTINEL}*/current();\n`;
        restagePreparedArchive(transaction, installed, loader);
        const current = JSON.parse(fs.readFileSync(transaction.receipt, "utf8"));
        assert.equal(current.phase, "prepared");
        assert.notEqual(current.patched.sha256, proofs.patched.sha256);
        assert.deepEqual(fileProof(transaction.archive), before);
        commitArchive(transaction, current, () => {});
        assert.equal(
            withArchive(transaction.archive, (archive) => readEntry(archive, entry).toString()),
            loader + "process.exit(0);\n",
        );
        fs.writeFileSync(transaction.backup, "damaged");
        assert.throws(() => upgradeNativeArchive(transaction, current, loader, () => {}), {
            issue: "backup",
        });
        assert.deepEqual(fileProof(transaction.archive), current.patched);
    },
);
