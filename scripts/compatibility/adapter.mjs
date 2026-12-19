import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseSync } from "oxc-parser";
import { registryBindings } from "./command-exports.mjs";
import {
    automatic,
    profileChange,
    profileFor,
    registrations,
    reviewedFiles,
} from "./enrollment.mjs";
import { projection, rendererExpression } from "./expressions.mjs";
import { checkSelection } from "./mode-exports.mjs";
import { regular, sha256 } from "./workspace.mjs";

const desktop = "src/extensions/desktop/native-modules.ts";
const legacy = "src/extensions/desktop/world.ts";
const sidebar = "src/runtime/sidebar-tasks.ts";
const tools = join(import.meta.dirname, "../..");
const formatter = createRequire(import.meta.url).resolve("@biomejs/biome/bin/biome");

function read(root, path) {
    const file = join(root, path);
    regular(file);
    const text = readFileSync(file, "utf8");
    const { program, errors } = parseSync(file, text);
    assert.equal(errors.length, 0);
    const functions = program.body
        .map((x) => x.declaration ?? x)
        .filter((x) => x.type === "FunctionDeclaration");
    const named = (name) => {
        const matches = functions.filter((x) => x.id.name === name);
        assert.equal(matches.length, 1, `unknown adapter boundary: ${name}`);
        return matches[0];
    };
    const source = (node) => text.slice(node.start, node.end);
    function site(fn, variable) {
        const body = named(fn).body.body;
        const targets = variable
            ? body
                  .flatMap((x) => x.declarations ?? [])
                  .filter((x) => x.id.name === variable)
                  .map((x) => x.init)
            : body.filter((x) => x.type === "ReturnStatement").map((x) => x.argument);
        assert.equal(targets.length, 1);
        const [node] = targets;
        return { path, fn, start: node.start, end: node.end, before: source(node) };
    }
    return { path, text, named, source, site };
}

function allowedSites(root, { mode, commands }, target) {
    const historical = !existsSync(join(root, desktop));
    const module = read(root, historical ? legacy : desktop);
    const surface = read(root, sidebar);
    const sites = {};
    if (mode === null)
        sites.mode = historical ? module.site("watchMain", "mode") : module.site("sidebarMode");
    if (!commands)
        sites.commands = historical
            ? module.site("protectWindowCommands", "registry")
            : module.site("modeCommands");
    if (historical) {
        const renderer = target.renderer.replace(/^webview/, "");
        assert(surface.text.includes(`const fedoraBuild = "${target.version}";`));
        assert(surface.text.includes(`["${renderer}", fedoraBuild]`));
        const site = surface.site("sidebarBuild");
        assert(site.before.includes("build === fedoraBuild"));
        const rpc = read(root, "src/runtime/window-rpc.ts");
        const guards = rpc
            .source(rpc.named("windowRpc"))
            .split("\n")
            .filter(
                (line) =>
                    line.includes("window !== window.top") || line.includes("location.origin !=="),
            );
        assert.equal(guards.length, 2, "missing official RPC ownership checks");
        sites.sidebar = { ...site, documentRejections: guards.map((x) => x.trim()) };
    }
    assert(Object.keys(sites).length > 0, "not a supported mode adapter failure");
    return sites;
}

function helper() {
    const sdk = read(tools, desktop);
    return sdk.source(sdk.named("modeExports"));
}

function verifySemantics(inputs, sites, { candidate, reference }) {
    const enrolling = inputs.trial?.needsProfile;
    if (enrolling || (inputs.rpc && sites.mode))
        checkSelection(candidate, enrolling ? inputs.rpc.candidate.kind : undefined);
    if (enrolling || (inputs.rpc && sites.commands)) registryBindings(candidate[1], reference[1]);
}

function candidateState(inputs, reference, candidate, profile, adding) {
    const menu = candidate.status === "menu-regression";
    const admittedBehavior = candidate.status === "pass";
    if (profile && inputs.rpc.candidate.kind === "host")
        assert(admittedBehavior, "known host renderer requires passing behavior");
    if (admittedBehavior) {
        assert(
            adding && candidate.continuity && candidate.state.commands,
            "passing behavior needs no repair",
        );
        assert.deepEqual(
            candidate.state,
            reference.state,
            "unconfirmed behavior on reused renderer",
        );
    } else if (menu || candidate.status === "menu-commands-regression") {
        assert(
            profile && inputs.candidate.renderer !== inputs.reference.renderer,
            "a known renderer with changed menu semantics requires review",
        );
        assert.deepEqual(candidate.state, {
            mode: "work",
            commands: menu,
            rows: ["ChatGPT Work", "Codex"],
        });
    } else assert.equal(candidate.status, "mode-regression");
    return { menu, admittedBehavior };
}

export function prepareTask(root, inputs, windows) {
    const { reference, candidate } = windows;
    assert.equal(reference.status, "pass");
    const profile = profileFor(inputs);
    const adding = registrations(inputs).length > 0;
    if (adding) {
        assert(existsSync(join(root, desktop)), "historical adapter cannot grant admission");
        profileChange(root, inputs);
    }
    const { menu, admittedBehavior } = candidateState(
        inputs,
        reference,
        candidate,
        profile,
        adding,
    );
    const sites =
        (menu || admittedBehavior) && !inputs.forceAgent
            ? {}
            : allowedSites(root, candidate.state, inputs.candidate);
    const loaded = { reference: reference.factories, candidate: candidate.factories };
    verifySemantics(inputs, sites, loaded);
    const task = {
        schemaVersion: 2,
        capability: "native-modes",
        inputs,
        expected: reference.state,
        observed: candidate.state,
        sites,
        allowedFiles: [...new Set(Object.values(sites).map((x) => x.path))],
        lookupApi: (menu || admittedBehavior) && !inputs.forceAgent ? null : helper(),
        controllerOnly: adding
            ? "Only the controller registers verified RPM and renderer identities. No Agent edits to these files."
            : null,
        loaded,
        validation: [
            "guarded mode menu and command registration",
            "both original RPMs: switching, remount, drawer, draft, focus and turn readback",
            "typecheck, lint, full tests, build, archive checks and isolated installation",
        ],
        stop: [
            "unknown or ambiguous factory",
            "need to modify any other site",
            "cannot preserve existing behavior or admission checks",
        ],
    };
    return { ...task, taskId: sha256(JSON.stringify(task)) };
}

function render(site, code, task) {
    if (site === "sidebar") return rendererExpression(code);
    const index = site === "mode" ? 0 : 1;
    const call = projection(code, site, task.loaded.candidate[index], task.loaded.reference[index]);
    return `${call} ?? ${task.sites[site].before}`;
}

function format(path, input) {
    return execFileSync(
        process.execPath,
        [formatter, "format", "--vcs-enabled=false", `--stdin-file-path=${path}`],
        { input, encoding: "utf8", cwd: tools, timeout: 10000 },
    );
}

function edited(root, path, edits, task) {
    const { text, named } = read(root, path);
    let output = text;
    const parts = edits
        .filter((x) => x.path === path)
        .sort((a, b) => task.sites[b.site].start - task.sites[a.site].start);
    for (const { site, code } of parts) {
        const target = task.sites[site];
        assert.equal(target.path, path);
        assert.equal(output.slice(target.start, target.end), target.before);
        output =
            output.slice(0, target.start) + render(site, code, task) + output.slice(target.end);
    }
    if (path === legacy) {
        const start = named("exported").start;
        assert(parts.every((x) => task.sites[x.site].start > start));
        assert.equal(helper(), task.lookupApi);
        output = `${output.slice(0, start)}${task.lookupApi}\n\n${output.slice(start)}`;
    }
    assert.equal(format(path, text), text, "formatting would change unrelated source");
    const result = format(path, output);
    assert.notEqual(result, text);
    return result;
}

export function materialize(root, task, edits) {
    assert(
        Array.isArray(edits) && (edits.length > 0 || automatic(task)),
        "missing adapter changes",
    );
    assert.deepEqual(edits.map((x) => x.site).sort(), Object.keys(task.sites).sort());
    assert.deepEqual([...new Set(edits.map((x) => x.path))].sort(), task.allowedFiles.toSorted());
    assert(task.allowedFiles.every((p) => [desktop, legacy, sidebar].includes(p)));
    verifySemantics(task.inputs, task.sites, task.loaded);
    const projection = profileChange(root, task.inputs);
    const files = Object.fromEntries(
        task.allowedFiles.map((path) => [path, edited(root, path, edits, task)]),
    );
    const changes = { ...projection, ...files };
    assert.deepEqual(Object.keys(changes).sort(), reviewedFiles(task).toSorted());
    return changes;
}
