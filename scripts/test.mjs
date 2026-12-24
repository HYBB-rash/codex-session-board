import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const sourceBuild = !existsSync("release.json");
if (sourceBuild) {
    const build = spawnSync(process.execPath, ["scripts/build.mjs"], { stdio: "inherit" });
    if (build.status !== 0) process.exit(build.status ?? 1);
}
const tests = spawnSync(
    process.execPath,
    [
        "--test",
        "dist/**/*.test.js",
        "acceptance/session-directory.test.mjs",
        "acceptance/shared-ledger.test.mjs",
        "acceptance/shared-session-records.test.mjs",
        "acceptance/local-host-commits.test.mjs",
        "acceptance/public-operations.test.mjs",
        "acceptance/session-assets.test.mjs",
        "acceptance/cloud-management.test.mjs",
        "acceptance/window-interaction.test.mjs",
        ...(sourceBuild
            ? [
                  "acceptance/history/*.test.mjs",
                  "scripts/check-locales.test.mjs",
                  "scripts/install-message.test.mjs",
                  "scripts/distribution/*.test.mjs",
                  "scripts/distribution/macos/*.test.mjs",
                  "scripts/distribution/windows/*.test.mjs",
                  "acceptance/live/composer/native-composer-proof.test.mjs",
                  "acceptance/live/compatibility/*.test.mjs",
                  "acceptance/sidebar-archive.test.mjs",
                  "acceptance/cloud-obligations.test.mjs",
                  "acceptance/archive-undo-receipt.test.mjs",
                  "acceptance/archive-reconciliation.test.mjs",
                  "acceptance/cloud-blocker-race.test.mjs",
              ]
            : []),
        "scripts/check-tsx-render.test.mjs",
        "scripts/format-tsx.test.mjs",
        "scripts/check-composer-boundary.test.mjs",
        "scripts/check-navigation-boundary.test.mjs",
        "scripts/check-session-boundary.test.mjs",
        "scripts/check-dropdown-boundary.test.mjs",
        "scripts/composer-build.test.mjs",
    ],
    { stdio: "inherit" },
);
process.exitCode = tests.status ?? 1;
