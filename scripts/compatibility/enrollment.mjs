import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { regular } from "./workspace.mjs";

const { consistentRenderer, fedoraBase } = createRequire(import.meta.url)(
    "../../src/extensions/desktop/fedora-renderers.ts",
);
export const profilesFile = "src/extensions/desktop/fedora-profiles.ts";
const digest = /^[0-9a-f]{64}$/;

export function profileFor({ reference, candidate, trial, rpc }) {
    if (!trial?.needsProfile) return;
    assert.equal(trial.mode, "private-rpm-root");
    assert.equal(trial.verified, true);
    assert.equal(trial.launcherGranted, false);
    const reused = candidate.renderer === reference.renderer;
    assert.equal(
        reused,
        candidate.rendererSha256 === reference.rendererSha256,
        "renderer path/digest conflict",
    );
    if (reused) assert.deepEqual(rpc.candidate, rpc.reference, "same renderer, different RPC");
    const known = Object.values(fedoraBase).find(
        (row) =>
            candidate.renderer === `webview${row.renderer}` &&
            row.rendererSha256 === candidate.rendererSha256,
    );
    assert.equal(rpc.candidate.kind, known?.rpc ?? "scoped-client", "unknown RPC profile");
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
    const renderer = candidate.renderer.slice("webview".length);
    return { version, ...hashes, renderer };
}

const header = "export const fedoraProfiles: readonly FedoraProfile[] = [";
const columns = [
    "version",
    "headerSha256",
    "payloadSha256",
    "binarySha256",
    "launcherSha256",
    "backendSha256",
    "archiveSha256",
    "rendererSha256",
    "renderer",
];

function encode(profile) {
    assert.deepEqual(Object.keys(profile), columns);
    assert.match(profile.version, /^\d+\.\d+\.\d+$/);
    for (const key of columns.slice(1, -1)) assert.match(profile[key], digest);
    const fields = columns
        .map((key) => `        ${key}: ${JSON.stringify(profile[key])},`)
        .join("\n");
    return `\n    {\n${fields}\n    },`;
}

function table(rows) {
    return rows.map(encode).join("") + (rows.length ? "\n" : "") + "];\n";
}

function bindings(before) {
    const parts = before.split(header);
    assert.equal(parts.length, 2, "profile table not found");
    const rows = [];
    for (const item of parts[1].matchAll(/\n {4}\{\n((?: {8}\w+: "[\w./$-]+",\n)+) {4}\},/g))
        rows.push(
            Object.fromEntries(
                [...item[1].matchAll(/ {8}(\w+): "([\w./$-]+)",\n/g)].map(([, k, v]) => [k, v]),
            ),
        );
    assert.equal(table(rows), parts[1], "unrecognized profile table");
    return rows;
}

export function registrations(inputs) {
    return [inputs, ...(inputs.additional ?? [])].map(profileFor).filter(Boolean);
}

export function profileChange(root, inputs) {
    const proposed = registrations(inputs);
    if (!proposed.length) return {};
    const path = join(root, profilesFile);
    regular(path);
    const before = readFileSync(path, "utf8");
    const rows = bindings(before);
    const count = rows.length;
    for (const next of proposed.toSorted((a, b) =>
        a.version.localeCompare(b.version, "en", { numeric: true }),
    )) {
        const existing = rows.find((row) => row.version === next.version);
        if (existing) assert.deepEqual(next, existing, "conflicting version registration");
        else rows.push(next);
    }
    for (const row of rows)
        assert(consistentRenderer(row, rows), "conflicting renderer registration");
    if (rows.length === count) return {};
    return {
        [profilesFile]: before.slice(0, before.indexOf(header) + header.length) + table(rows),
    };
}

export function automatic(task) {
    return Boolean(
        !task.inputs?.forceAgent &&
            (task.inputs?.trial?.needsProfile ||
                task.inputs?.additional?.some((x) => x.trial?.needsProfile)) &&
            task.allowedFiles?.length === 0 &&
            Object.keys(task.sites).length === 0,
    );
}

export function reviewedFiles(task) {
    const { allowedFiles, inputs } = task;
    assert(!allowedFiles.includes(profilesFile), "no Agent access to admission data");
    return registrations(inputs).length ? [...allowedFiles, profilesFile].sort() : allowedFiles;
}
