import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { userInfo } from "node:os";
import { basename, join } from "node:path";
import { fileHash } from "../../../scripts/compatibility/official.mjs";

const { HOME: home, XDG_DATA_HOME: data } = process.env;
assert(process.getuid() > 0 && userInfo().homedir !== home && realpathSync(home) === home);
assert.match(basename(home), /^isolated-recovery-[A-Za-z0-9]{6}$/);
assert.equal(data, join(home, "data"));
assert.match(basename(join(home, "..")), /^\.recovery-[A-Za-z0-9]{6}$/);
const [action, source, release, expected] = process.argv.slice(2);
assert.match(release, /^[a-f0-9]{64}$/);
const load = createRequire(join(process.cwd(), "dist", "installer", "paths.js"));
const { exclusiveControl } = load("./official/control.js");
const { linuxOfficialRoot, installLinuxLauncher, uninstallLinuxLauncher } = load(
    "./official/linux-install.js",
);
const { linuxBuild } = load("./official/linux-host.js");
const { releasePointer } = load("./release/store.js");
const { verifyRelease } = load("./release/manifest.js");
const store = join(linuxOfficialRoot, "state/releases");
const launcher = join(data, "applications/codex-enhancer.desktop");
const installed = join(store, release);
assert.equal(linuxOfficialRoot, join(data, "codex-enhancer/official"));
const verify = (dir) => verifyRelease(dir, "linux-official", release);
function current() {
    assert.equal(realpathSync(store), store);
    assert.equal(releasePointer(store)?.current, release);
    const desktopSha256 = fileHash(launcher);
    assert(readFileSync(launcher, "utf8").includes(join(installed, "dist/bin/codex-enhancer.js")));
    return { installed, desktopSha256, version: verify(installed).version };
}
async function exercise() {
    const build = linuxBuild();
    const pointer = releasePointer(store);
    assert.equal(pointer?.current ?? "empty", expected);
    if (action === "damage") {
        const found = current();
        const file = join(installed, "dist/board-assets/version.txt");
        fileHash(file);
        appendFileSync(file, "\n");
        assert.throws(
            () => verify(installed),
            (error) =>
                error.issue === "digest" ||
                (error.issue === undefined &&
                    error.message === "release files differ from their SHA-256 manifest"),
        );
        return { ...found, build, detected: "invalid-runtime" };
    }
    if (action === "disable") {
        const found = current();
        uninstallLinuxLauncher();
        assert(!existsSync(launcher));
        return { ...found, build, removed: true };
    }
    assert.equal(action, "select");
    if (!pointer) assert(!existsSync(data));
    const version = verify(source).version;
    assert.equal(installLinuxLauncher(source).path, launcher);
    const found = current();
    assert.equal(found.version, version);
    assert.deepEqual(releasePointer(store), {
        current: release,
        previous: pointer?.current ?? null,
    });
    return { ...found, build };
}

const receipt = await exclusiveControl(
    "installation",
    exercise,
    join(home, ".codex-enhancer/official-window"),
);
console.log(JSON.stringify({ action, release, ...receipt }));
