import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "esbuild";

process.chdir(resolve(import.meta.dirname, ".."));

const runNode = (...args) => execFileSync(process.execPath, args, { stdio: "inherit" });
runNode("scripts/check-locales.mjs");
runNode("node_modules/vue-tsc/bin/vue-tsc.js", "-p", "tsconfig.json");
runNode("scripts/emit-node.mjs");
await import("../dist/i18n/command/initialize.js");
const { distributionIssue } = await import("../dist/i18n/command/distribution.js");
const { CODEX_ENHANCER_MAC_LISTENER: listenerInput } = process.env;
const { listenerTool, listenerDigest } = createRequire(import.meta.url)(
    "../dist/installer/official/mac-listener.js",
);
function checkedListener(file) {
    const bytes = readFileSync(file);
    if (createHash("sha256").update(bytes).digest("hex") !== listenerDigest)
        throw distributionIssue("macBinary");
    return bytes;
}
if (existsSync(listenerTool)) checkedListener(listenerTool);
if (listenerInput) {
    const bytes = checkedListener(listenerInput);
    if (!existsSync(listenerTool)) writeFileSync(listenerTool, bytes, { flag: "wx", mode: 0o755 });
}

await build({
    entryPoints: ["src/extensions/preview.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    legalComments: "eof",
    logLevel: "warning",
    outfile: "dist/extensions/preview.js",
});
await build({
    entryPoints: ["src/extensions/desktop/world.ts"],
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
    globalName: "enhancerDesktopWorld",
    logLevel: "warning",
    outfile: "dist/extensions/desktop/world.browser.js",
});
await build({
    entryPoints: ["src/ui/entry/official/inject.ts"],
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
    logLevel: "warning",
    outfile: "dist/official/inject.js",
});
for (const surface of ["desktop", "standalone"]) {
    runNode(
        "node_modules/vite/bin/vite.js",
        "build",
        "--config",
        `src/ui/entry/${surface}/vite.config.mts`,
        "--logLevel",
        "warn",
    );
}
if (process.platform !== "win32") {
    chmodSync("dist/bin/codex-enhancer.js", 0o755);
    chmodSync("dist/bin/codex-session-board.js", 0o755);
}
