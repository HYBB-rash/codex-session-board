import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { userInfo } from "node:os";
import { basename, join } from "node:path";
import { fileHash } from "./official.mjs";

const { HOME: home, XDG_DATA_HOME: data } = process.env;
assert(process.getuid() > 0 && home !== userInfo().homedir && realpathSync(home) === home);
assert.match(basename(home), /^isolated-install-[\w-]+$/);
assert.equal(data, join(home, "data"));
const [action, version, release] = process.argv.slice(2);
assert.match(release, /^[a-f0-9]{64}$/);
const candidate = process.cwd();
const load = createRequire(join(candidate, "release.json"));
const { verifyRelease } = load("./dist/installer/release/manifest.js");
assert.equal(verifyRelease(candidate, "linux-official", release).version, version);
const { exclusiveControl } = load("./dist/installer/official/control.js");
const { linuxOfficialRoot, installLinuxLauncher, uninstallLinuxLauncher } = load(
    "./dist/installer/official/linux-install.js",
);
const { releasePointer } = load("./dist/installer/release/store.js");
const { linuxBuild } = load("./dist/installer/official/linux-host.js");
assert.equal(linuxOfficialRoot, join(data, "codex-enhancer", "official"));

await exclusiveControl(
    "installation",
    async () => {
        const store = join(linuxOfficialRoot, "state", "releases");
        const installed = join(store, release);
        const launcher = join(data, "applications", "codex-enhancer.desktop");
        if (action === "install") {
            assert(!existsSync(data));
            assert.equal(installLinuxLauncher(candidate).path, launcher);
        } else assert.equal(action, "uninstall");
        assert.deepEqual(releasePointer(store), { current: release, previous: null });
        const manifest = verifyRelease(installed, "linux-official", release);
        assert.equal(manifest.version, version);
        const desktopSha256 = fileHash(launcher);
        assert(
            readFileSync(launcher, "utf8").includes(join(installed, "dist/bin/codex-enhancer.js")),
        );
        if (action === "uninstall") {
            uninstallLinuxLauncher();
            assert(!existsSync(launcher));
        }
        console.log(
            JSON.stringify({
                action,
                version,
                installed,
                release,
                desktopSha256,
                files: manifest.files.length,
                build: linuxBuild(),
            }),
        );
    },
    join(home, ".codex-enhancer", "official-window"),
);
