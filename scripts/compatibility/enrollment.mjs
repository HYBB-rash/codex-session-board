import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { regular } from "./workspace.mjs";

export const profilesFile = "src/extensions/desktop/fedora-profiles.ts";
const digest = /^[0-9a-f]{64}$/;

export function profileFor({ reference, candidate, trial, rpc }) {
    if (!trial?.needsProfile) return;
    assert.equal(trial.mode, "private-rpm-root");
    assert.equal(trial.verified, true);
    assert.equal(trial.launcherGranted, false);
    assert.equal(rpc.candidate.kind, "scoped-client", "unknown RPC profile");
    const { version } = candidate;
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.equal(trial.owner, `chatgpt-${version}-1.x86_64`);
    const hashes = {
        headerSha256: candidate.rpm,
        payloadSha256: candidate.payload,
        binarySha256: candidate.binarySha256,
        launcherSha256: candidate.launcherSha256,
        backendSha256: candidate.backendSha256,
        archiveSha256: candidate.archiveSha256,
        rendererSha256: candidate.rendererSha256,
    };
    for (const hash of [trial.inventorySha256, candidate.packageSha256, ...Object.values(hashes)])
        assert.match(hash, digest);
    assert.match(candidate.renderer, /^webview\/assets\/[\w$-]+(?:\.[\w$-]+)*\.js$/);
    assert.notEqual(
        candidate.renderer,
        reference.renderer,
        "renderer path already present; cannot infer a missing binding",
    );
    const renderer = candidate.renderer.slice("webview".length);
    return { version, ...hashes, renderer };
}

export function profileChange(root, inputs) {
    const profile = profileFor(inputs);
    if (!profile) return {};
    const path = join(root, profilesFile);
    regular(path);
    const before = readFileSync(path, "utf8");
    const header = "export const fedoraProfiles: readonly FedoraProfile[] = [";
    assert.equal(before.split(header).length, 2, "profile table not found");
    assert(before.endsWith("];\n"));
    for (const key of ["version", "renderer"])
        assert(!before.includes(JSON.stringify(profile[key])), `duplicate registration: ${key}`);
    const rows = Object.entries(profile)
        .map(([key, value]) => `        ${key}: ${JSON.stringify(value)},`)
        .join("\n");
    const text = `${before.slice(0, -3).trimEnd()}\n    {\n${rows}\n    },\n];\n`;
    return { [profilesFile]: text };
}

export function automatic(task) {
    return Boolean(
        task.inputs?.trial?.needsProfile &&
            task.allowedFiles?.length === 0 &&
            Object.keys(task.sites).length === 0,
    );
}

export function reviewedFiles(task) {
    const { allowedFiles, inputs } = task;
    assert(!allowedFiles.includes(profilesFile), "no Agent access to admission data");
    return profileFor(inputs) ? [...allowedFiles, profilesFile].sort() : allowedFiles;
}
