import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { json, save } from "./evidence.mjs";
import { installationStore, selectedFiles } from "./selection.mjs";

const store = "/isolated/codex-enhancer/official/state/releases";
const command = "installer/official/linux-command.js";

function args(temp, entry, current) {
    const mounts = ["active.json"];
    for (const id of new Set([entry, current])) {
        assert.match(id, /^[0-9a-f]{64}$/);
        mounts.push(`${id}/dist`, `${id}/release.json`);
    }
    const data = installationStore();
    return [
        ..."--unshare-all --die-with-parent --new-session --clearenv".split(" "),
        ..."--setenv PATH /usr/bin:/bin --setenv HOME /home/tester".split(" "),
        ..."--setenv XDG_DATA_HOME /isolated --setenv NODE_V8_COVERAGE /coverage".split(" "),
        ...["/usr/bin", "/usr/lib64", "/usr/share"].flatMap((path) => ["--ro-bind", path, path]),
        ..."--symlink usr/bin /bin --symlink usr/lib64 /lib64 --proc /proc --dev /dev".split(" "),
        ..."--tmpfs /tmp --tmpfs /home --dir /home/tester".split(" "),
        "--ro-bind",
        join(temp, "passwd"),
        "/etc/passwd",
        "--ro-bind",
        realpathSync(process.execPath),
        "/node",
        ...mounts.flatMap((path) => ["--ro-bind", join(data, path), join(store, path)]),
        "--bind",
        join(temp, "coverage"),
        "/coverage",
        "--chdir",
        "/home/tester",
        "/node",
        join(store, entry, "dist/bin/codex-enhancer.js"),
        "official",
        "desktop",
        "start",
    ];
}

function covered(processes, id, path, name) {
    const url = `file://${join(store, id, "dist", path)}`;
    const matches = processes.filter(({ result }) =>
        result.some(
            (script) =>
                script.url === url &&
                script.functions.some((f) => f.functionName === name && f.ranges[0]?.count > 0),
        ),
    );
    assert.equal(matches.length, 1, `desktop handoff: missing or duplicate ${name}`);
    return matches[0];
}

export function confirmHandoff(processes, entry, current) {
    const desktop = covered(processes, entry, command, "runLinuxDesktopEntry");
    const selected = covered(processes, current, "bin/codex-enhancer.js", "start");
    assert.notEqual(desktop, selected);
    assert.equal(
        covered(processes, current, "installer/official/control.js", "requireTrustedDevice"),
        selected,
    );
    const count = entry === current ? 2 : 3;
    assert.equal(processes.length, count);
    if (entry !== current) {
        const child = covered(processes, entry, command, "runChild");
        assert(child !== desktop && child !== selected);
    }
    return { entry, current, processes: count, stoppedAt: "consent-required" };
}

export function observeHandoff({ selection, access }, temp) {
    const { entry } = selection;
    const current = access.installed.release;
    assert(process.getuid() > 0);
    assert.deepEqual(selectedFiles(access.installed), selection);
    const coverage = join(temp, "coverage");
    mkdirSync(coverage, { mode: 0o700 });
    save(
        join(temp, "passwd"),
        `tester:x:${process.getuid()}:${process.getgid()}:test:/home/tester:/bin/bash\n`,
    );
    const result = spawnSync("/usr/bin/bwrap", args(temp, entry, current), {
        env: { PATH: "/usr/bin:/bin" },
        encoding: "utf8",
        timeout: 15000,
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 1, "desktop must stop without consent");
    assert.match(result.stderr, /official trust-local/);
    const samples = readdirSync(coverage).map((file) => json(join(coverage, file)));
    return confirmHandoff(samples, entry, current);
}

export function verifyHandoff(record) {
    const { entry } = record.selection;
    if (record.access.installed.status === "not-installed") {
        assert.deepEqual(record.selection, { status: "not-installed" });
        assert.equal(record.handoff, undefined);
        return;
    }
    const current = record.access.installed.release;
    for (const id of [current, entry]) assert.match(id, /^[a-f0-9]{64}$/);
    assert.deepEqual(record.handoff, {
        entry,
        current,
        processes: entry === current ? 2 : 3,
        stoppedAt: "consent-required",
    });
}
