import assert from "node:assert/strict";
import {
    chmodSync,
    linkSync,
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { projectSigner } from "./fedora/sign.mjs";

const linux = { skip: process.platform !== "linux" };
const key = "0123456789abcdef0123".repeat(2);

function fixture(t) {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), "rpm-signer-")));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    const home = join(base, "project");
    return { home, pin: join(home, "fingerprint") };
}

test("only an absent project signing directory permits disposable RPM signing", linux, (t) => {
    const { home, pin } = fixture(t);
    assert.equal(projectSigner(home), null);
    mkdirSync(home, { mode: 0o700 });
    assert.throws(() => projectSigner(home), { code: "ENOENT" });
    for (const invalid of ["", key.slice(-16), `${key}\n${key}`, `${key}!%{name}`]) {
        writeFileSync(pin, invalid, { mode: 0o600 });
        assert.throws(() => projectSigner(home), /Invalid RPM signing fingerprint/);
    }
    writeFileSync(pin, `${key}\n`);
    assert.deepEqual(projectSigner(home), { home, fingerprint: key.toUpperCase() });
});

test("RPM signing rejects shared or redirected key locations", linux, (t) => {
    const { home, pin } = fixture(t);
    mkdirSync(home, { mode: 0o700 });
    writeFileSync(pin, key, { mode: 0o600 });
    symlinkSync(home, `${home}-alias`);
    assert.throws(() => projectSigner(`${home}-alias`), /Unsafe RPM signing directory/);
    chmodSync(home, 0o755);
    assert.throws(() => projectSigner(home), /Unsafe RPM signing directory/);
    chmodSync(home, 0o700);
    chmodSync(pin, 0o666);
    assert.throws(() => projectSigner(home), /Unsafe RPM fingerprint file/);
    chmodSync(pin, 0o600);
    linkSync(pin, `${pin}-duplicate`);
    assert.throws(() => projectSigner(home), /Unsafe RPM fingerprint file/);
    rmSync(pin);
    symlinkSync(`${pin}-duplicate`, pin);
    assert.throws(() => projectSigner(home), /Unsafe RPM fingerprint file/);
});
