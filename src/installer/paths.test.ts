import assert from "node:assert/strict";
import { homedir } from "node:os";
import * as path from "node:path";
import test from "node:test";
import { IN_PLACE_ROOT } from "./constants.js";
import {
    inPlaceReleaseStore,
    inPlaceUserDirectory,
    logs,
    outputDir,
    root,
    runtimeMain,
    stateDir,
} from "./paths.js";

test("compiled files sit in dist and runtime data stays in the repository", () => {
    assert.equal(path.basename(outputDir), "dist");
    assert.equal(root, path.dirname(outputDir));
    assert.equal(runtimeMain, path.join(outputDir, "runtime", "main.js"));
    assert.equal(stateDir, path.join(root, "state"));
    assert.equal(logs, path.join(root, "logs"));
});

test("in-place user state follows absolute XDG paths while releases stay system-wide", (context) => {
    const env = process.env;
    process.env = { ...env };
    context.after(() => {
        process.env = env;
    });
    const fallback = path.join(homedir(), ".local/state");
    const custom = path.resolve("private state");
    const variable = "XDG_STATE_HOME";
    for (const xdg of [undefined, "", "relative/state", custom]) {
        if (xdg === undefined) delete process.env[variable];
        else process.env[variable] = xdg;
        const state = xdg === custom ? custom : fallback;
        assert.equal(inPlaceUserDirectory(), path.join(state, "codex-enhancer/in-place"));
        assert.equal(inPlaceReleaseStore(), path.join(IN_PLACE_ROOT, "state/releases"));
    }
});
