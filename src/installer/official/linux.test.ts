import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stockEntry } from "./linux-install.js";
import { migrateLinuxBoard } from "./linux-migration.js";
import { linuxLoopbackOwner } from "./linux-process.js";

const listener = 'LISTEN 0 10 127.0.0.1:42150 0.0.0.0:* users:(("ChatGPT",pid=20,fd=3))';

test("Linux devtools needs one IPv4 loopback listener owned by the registered process", () => {
    assert.equal(linuxLoopbackOwner(listener, 42150, 20), true);
    assert.equal(linuxLoopbackOwner(listener, 42150, 21), false);
    assert.equal(linuxLoopbackOwner(listener.replace("127.0.0.1", "0.0.0.0"), 42150, 20), false);
    assert.equal(
        linuxLoopbackOwner(
            listener.replace(
                '("ChatGPT",pid=20,fd=3)',
                '("ChatGPT",pid=20,fd=3),("other",pid=21,fd=3)',
            ),
            42150,
            20,
        ),
        false,
    );
    assert.equal(linuxLoopbackOwner(`${listener}\n${listener}`, 42150, 20), false);
});

test("the registered App can share its debug listener with direct children using the inherited descriptor", () => {
    const inherited =
        'LISTEN 0 10 127.0.0.1:42150 0.0.0.0:* users:(("codex",pid=21,fd=3),("MainThread",pid=22,fd=3),("ChatGPT",pid=20,fd=3))';
    const child = (owner: number) => [21, 22].includes(owner);
    assert.equal(linuxLoopbackOwner(inherited, 42150, 20, child), true);
    assert.equal(
        linuxLoopbackOwner(inherited.replace("pid=22,fd=3", "pid=22,fd=4"), 42150, 20, child),
        false,
    );
    assert.equal(linuxLoopbackOwner(inherited, 42150, 20), false);
    assert.equal(
        linuxLoopbackOwner(inherited.replace('("ChatGPT",pid=20,fd=3)', ""), 42150, 20, () => true),
        false,
    );
    assert.equal(
        linuxLoopbackOwner(inherited.replace("pid=21", "pid=23"), 42150, 20, child),
        false,
    );
});

test("the original launcher keeps protocol handlers and RPM desktop actions", () => {
    const source = `[Desktop Entry]\nName=Codex\nExec=codex %u\nDBusActivatable=true\nMimeType=x-scheme-handler/codex;\n[Desktop Action Update]\nExec=updater\n`;
    const entry = stockEntry(source, '"/path with spaces/node" official desktop open-original');
    assert.match(entry, /^Exec="\/path with spaces\/node" official desktop open-original %u$/m);
    assert.match(entry, /^MimeType=x-scheme-handler\/codex;$/m);
    assert.match(entry, /\[Desktop Action Update\]\nExec=updater/);
    assert.doesNotMatch(entry, /^DBusActivatable=/m);
});

test("old board data publishes as a unit and retains destination edits on retry", (context) => {
    const fixture = mkdtempSync(join(tmpdir(), "enhancer-linux-migration-"));
    context.after(() => rmSync(fixture, { recursive: true, force: true }));
    const old = join(fixture, "old");
    const state = join(fixture, "new");
    const source = join(old, "session-board");
    const target = join(state, "session-board");
    mkdirSync(source, { recursive: true });
    mkdirSync(state);
    writeFileSync(join(source, "config.json"), "{broken");
    writeFileSync(join(source, "ledger.json"), '{"account":{}}');
    writeFileSync(join(source, "board-service.json"), "{}");
    assert.throws(() => migrateLinuxBoard(state, old), SyntaxError);
    assert.deepEqual(readdirSync(state), []);
    writeFileSync(join(source, "config.json"), "{}");
    migrateLinuxBoard(state, old);
    assert.deepEqual(readdirSync(target).sort(), ["config.json", "ledger.json"]);
    writeFileSync(join(target, "config.json"), '{"port":12345}');
    migrateLinuxBoard(state, old);
    assert.equal(readFileSync(join(target, "config.json"), "utf8"), '{"port":12345}');
    assert.equal(readFileSync(join(source, "config.json"), "utf8"), "{}");
});
