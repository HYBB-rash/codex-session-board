import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { model, modelSeen } from "./composer/native-composer-cdp.mjs";

const root = resolve("codex");
assert.equal(root, process.env.CODEX_HOME);
assert.equal(process.env.HOME, process.cwd());
assert.deepEqual((await readdir(root)).sort(), ["auth.json", "config.toml"]);
try {
    const cli = spawn(
        "/usr/lib/chatgpt/resources/codex",
        ["exec", "--skip-git-repo-check", "--json", "offline index fixture"],
        { stdio: ["ignore", "pipe", "ignore"] },
    );
    let events = "";
    cli.stdout.on("data", (bytes) => {
        events += bytes;
    });
    const [code] = await once(cli, "close");
    assert.equal(code, 0);
    assert.equal(modelSeen.length, 1);
    const files = (await readdir(root)).filter((name) =>
        /^thread_history_\d+\.sqlite(-wal|-shm)?$/.test(name),
    );
    assert.ok(files.length);
    const row = events
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .find((value) => value.type === "thread.started");
    assert.ok(row?.thread_id);
    await mkdir("isolated-index");
    await writeFile("isolated-index/thread", row.thread_id, { mode: 0o600 });
    for (const file of files) await rename(resolve(root, file), resolve("isolated-index", file));
} finally {
    model.close();
    model.closeAllConnections();
}
