import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encodeHeader } from "../dist/installer/asar.js";
import { sha256 } from "../dist/installer/file-hash.js";
import { compareBuildIndexes } from "./composer-build-diff.mjs";
import { buildIndex } from "./composer-build-index.mjs";

function writeArchive(path, contents) {
    const header = { files: {} };
    let offset = 0;
    const body = Object.entries(contents).map(([entry, text]) => {
        const segments = entry.split("/");
        const name = segments.pop();
        let directory = header;
        for (const segment of segments) directory = directory.files[segment] ??= { files: {} };
        const bytes = Buffer.from(text);
        directory.files[name] = { offset: String(offset), size: bytes.length };
        offset += bytes.length;
        return bytes;
    });
    writeFileSync(path, Buffer.concat([encodeHeader(header), ...body]));
}

const composer = `same(e, t, n) {
    const dep = n("known");
    n(dep.dynamic);
    n.d(t, { ComposerContent: () => dep });
    ((t, n) => { t.shadowed = true; n("shadowed"); })({}, n);
    throw new Error("composer.submitButtonTooltip.send submitTarget getPersistedText");
}`;
const chunk = "webview/assets/async/chunk.js";
const variant = "webview/assets/async/variant.js";
const sidebar = "webview/assets/async/sidebar.js";
const sidebarSource = `export const __webpack_modules__={
    route(e,t,n) { if(t.sitePreviewDraft)t.homeDraftClientThreadId=e.get(n.RH,t.key); },
    copy(e,t,n) { t.homeDraftClientThreadId=e.homeDraftClientThreadId; },
    automatic(e,t,n) { t.registerSubmitHandler(() => n(e.submitTarget, e.ownMessageTiming)); },
    markers(e,t,n) { t.scroll = "data-app-action-sidebar-scroll"; },
    frame(e,t,n) { return { "data-app-shell-workspace-row": true, "data-app-shell-frame": true }; },
    surface(e,t,n) { return { "data-app-shell-main-surface": true }; },
    bar(e,t,n) { return { "data-app-shell-titlebar": true }; },
    scroll(e,t,n) { t.timelineScroll = "data-app-action-timeline-scroll"; },
    popup(e,t,n) { return { "data-composer-overlay-floating-ui": true }; },
    query(e,t,n) {
        return e.querySelector("[data-app-shell-frame] [data-app-shell-workspace-row] [data-app-shell-titlebar] [data-app-shell-main-surface] [data-app-action-timeline-scroll] [data-composer-overlay-floating-ui]");
    },
    shell(e,t,n) {
        const markers = n("markers");
        return { "data-app-shell-page-sidebar": true, ...markers.rW.sidebarScroll };
    }
};`;
const source = `/*🧪*/export const __webpack_modules__={${composer}, [key]: unknown};\n//# sourceMappingURL=chunk.js.map`;

function createFixture(context) {
    const resources = mkdtempSync(join(tmpdir(), "composer-index-"));
    context.after(() => rmSync(resources, { recursive: true, force: true }));
    writeArchive(join(resources, "app.asar"), {
        "package.json": JSON.stringify({ main: "startup.js", version: "1.2.3" }),
        "startup.js": `throw new Error("app startup must not run");\n//# sourceMappingURL=startup.js.map`,
        "webview/index.html": '<script type="module" src="/assets/main.js"></script>',
        "webview/assets/main.js": `const loader="__rspack_esm_runtime";export { loader as __webpack_require__ };`,
        [chunk]: source,
        [sidebar]: sidebarSource,
        [`${chunk}.map`]: JSON.stringify({
            version: 3,
            mappings: "AAAA",
            sources: ["original.js"],
            sourcesContent: ["const original = 1;"],
        }),
        [variant]: `export const __webpack_modules__={["same"]: (e,t,n) => n("variant")};`,
    });
    const out = join(resources, "cache");
    const { path } = buildIndex({ resources, out, platform: "linux", arch: "x64" });
    return { index: JSON.parse(readFileSync(path)), out, resources };
}

test("the static index preserves factory variants, source provenance and unresolved expressions", (context) => {
    const { index, out } = createFixture(context);
    const records = index.records.filter(({ id }) => id === "same");
    assert.equal(records.length, 2);
    const [first, second] = records;
    assert.equal(first.entry, chunk);
    assert.equal(source.slice(first.start, first.end), composer);
    assert.equal(first.sha256, sha256(composer));
    assert.equal(first.view.formatted, true);
    const view = readFileSync(join(out, first.view.filename), "utf8");
    const marker = "getPersistedText";
    const { view: generated, original } = first.view.markerOffsets[marker][0];
    assert.equal(view.slice(generated, generated + marker.length), marker);
    assert.equal(source.slice(original, original + marker.length), marker);
    assert.deepEqual(first.exports, ["ComposerContent"]);
    assert.deepEqual(first.dependencies, ["known"]);
    assert.deepEqual(
        first.unresolved.map(({ reason }) => reason),
        ["dynamic module dependency"],
    );
    assert.equal(second.entry, variant);
    assert.notEqual(first.sha256, second.sha256);
    assert.deepEqual(second.dependencies, ["variant"]);
    const chunkResource = index.resources.find(({ entry }) => entry === chunk);
    assert.equal(chunkResource.unresolved[0].reason, "non-static module key or factory");
    assert.equal(chunkResource.sourceMaps[0].status, "contains-original-source");
    assert.equal(index.resources[0].sourceMaps[0].status, "absent-from-archive");
    assert.equal(index.assetCoverage.sourceMapEntries.length, 1);
    assert.equal(
        index.records.find(({ roles }) => roles.includes("rendererEntry")).entry,
        "webview/assets/main.js",
    );
});

test("ambiguity and missing candidates leave behavior and enablement unverified", (context) => {
    const { index } = createFixture(context);
    const composer = index.records.find((row) => row.roles.includes("composer"));
    const candidate = {
        ...index,
        records: [
            { ...composer, id: "updated", entry: "first.js" },
            { ...composer, id: "updated", entry: "second.js" },
        ],
    };
    const report = compareBuildIndexes(index, candidate);
    const results = report.capabilities["open-and-ready"];
    const [startup, _entry, editor] = results.buildMatching;
    assert.equal(startup.comparisons[0].status, "missing");
    assert.equal(editor.comparisons[0].status, "ambiguous");
    assert.equal(editor.comparisons[0].candidates.length, 2);
    assert.equal(results.behavior.status, "requires-runtime-verification");
    assert.equal(report.automaticallyEnablesBindings, false);
});

test("sidebar matching distinguishes the marker table from a consuming factory", (context) => {
    const { index } = createFixture(context);
    const owner = index.records.find((row) => row.roles.includes("taskSidebarScrollOwner"));
    const markers = index.records.find((row) => row.roles.includes("taskSidebarScroll"));
    assert.deepEqual(owner.dependencies, [markers.id]);
    assert.equal(sidebarSource.slice(owner.start, owner.start + 5), "shell");
    const candidate = {
        ...index,
        records: [{ ...owner, id: "moved", entry: "new.js" }],
    };
    const report = compareBuildIndexes(index, candidate);
    const { buildMatching, behavior } = report.capabilities["task-sidebar-surface"];
    assert.equal(
        buildMatching.find(({ role }) => role === "taskSidebarScroll").comparisons[0].status,
        "missing",
    );
    const comparison = buildMatching.find(({ role }) => role === "taskSidebarScrollOwner")
        .comparisons[0];
    assert.equal(comparison.status, "changed");
    assert.equal(comparison.previousLocatorStillMatches, false);
    assert.equal(behavior.status, "requires-runtime-verification");
    assert.equal(report.automaticallyEnablesBindings, false);
});

test("the overlay tracks shell declarations independently of legacy panes and selector consumers", (context) => {
    const { index } = createFixture(context);
    assert.equal(index.roleEvidence.conversationLayout.status, "unknown");
    const candidate = { ...index, records: index.records.filter((row) => row.entry !== sidebar) };
    const report = compareBuildIndexes(index, candidate);
    const { buildMatching, behavior } = report.capabilities["conversation-layout"];
    for (const [role, id] of [
        ["conversationFrame", "frame"],
        ["conversationSurface", "surface"],
        ["conversationTitlebar", "bar"],
        ["timelineScrollMarker", "scroll"],
        ["composerOverlay", "popup"],
    ]) {
        const rows = index.records.filter((row) => row.roles.includes(role));
        assert.deepEqual(
            rows.map((row) => row.id),
            [id],
        );
        assert.equal(
            buildMatching.find((match) => match.role === role).comparisons[0].status,
            "missing",
        );
    }
    assert.equal(behavior.status, "requires-runtime-verification");
    assert.equal(report.automaticallyEnablesBindings, false);
});

test("manual role locations are tied to the build and exact factory without enabling behavior", (context) => {
    const { index, resources, out } = createFixture(context);
    const role = "taskSidebarScrollOwner";
    const record = index.records.find(({ roles }) => roles.includes(role));
    const confirmations = join(resources, "confirmations.json");
    const options = { resources, out, platform: "linux", arch: "x64", confirmations };
    const { entry, id, sha256 } = record;
    const basis = "The shell spreads the native scroll attributes.";
    const write = (digest) =>
        writeFileSync(
            confirmations,
            JSON.stringify({
                [index.build.sha256]: [{ role, entry, id, sha256: digest, basis }],
            }),
        );
    write(sha256);
    const confirmed = JSON.parse(readFileSync(buildIndex(options).path));
    assert.deepEqual(confirmed.roleEvidence[role], {
        status: "manually-located",
        candidateCount: 1,
    });
    assert.equal(confirmed.roleEvidence.nativeRouter.status, "unknown");
    assert.equal(confirmed.records.find((row) => row.id === id).confirmations[role], basis);
    assert.equal(
        compareBuildIndexes(index, confirmed).capabilities["task-sidebar-surface"].behavior.status,
        "requires-runtime-verification",
    );
    write("wrong-digest");
    assert.throws(() => buildIndex(options), /one exact match/);
});

test("draft slot assignment and automatic submit can move independently of ComposerContent", (context) => {
    const { index } = createFixture(context);
    const candidate = { ...index, records: index.records.filter(({ entry }) => entry !== sidebar) };
    const report = compareBuildIndexes(index, candidate);
    for (const [capability, role, id] of [
        ["open-and-ready", "draftIdentity", "route"],
        ["native-submission", "automaticSubmission", "automatic"],
    ]) {
        const records = index.records.filter(({ roles }) => roles.includes(role));
        assert.deepEqual(
            records.map((item) => item.id),
            [id],
        );
        const match = report.capabilities[capability].buildMatching.find(
            (item) => item.role === role,
        );
        assert.equal(match.comparisons[0].status, "missing");
    }
    assert.equal(report.automaticallyEnablesBindings, false);
});

test("an entry can own factories next to its startup script without executing them", async () => {
    const { parseResource } = await import("./composer-build-syntax.mjs");
    const entry = `
        const unused={trap(){throw Error("not a factory")}};
        var table={37(m,e,r){ r.d(e, {}, {api:()=>r}); throw Error("dispatchHostMessage(e){ mcp-request-delivery") }};
        function load(id){throw Error("never execute")}
        load.m=table,load.c={};
        const alias=load;
        export {alias as __webpack_require__};
        const marker="__rspack_esm_runtime";`;
    const result = parseResource("entry.js", entry, new Set(["trap"]), false);
    assert.equal(result.rendererEntry, true);
    assert.deepEqual(
        result.factories.map((f) => f.id),
        ["37"],
    );
    const [factory] = result.factories;
    assert.deepEqual(factory.roles, ["hostMessages"]);
    assert.deepEqual(factory.exports, ["api"]);
    assert.ok(entry.slice(factory.start, factory.end).startsWith("37("));
    const ambiguous = parseResource(
        "entry.js",
        entry.replace("load.m=table", "load.m=unused,load.m=table"),
        new Set(["trap"]),
        false,
    );
    assert.deepEqual(ambiguous.factories, []);
    assert.ok(ambiguous.unresolved.length);
});

test("Work attempt discovery checks the exported atoms independently of dependency IDs", async () => {
    const { parseResource } = await import("./composer-build-syntax.mjs");
    const factory = (id, dependency, names) => `
        ${id}(e,t,n){
            const a=n("${dependency}"),b=a.b(a.u,e=>!1),c=a.b(a.u,e=>null);
            const d=a.i(a.u,(e,{get:t})=>{let k=t(c,e)??e;return null!=k&&t(b,k)});
            function write(e,t,n){e.set(b,t,n)}
            n.d(t,{},{${names.map((name) => `${name}:d`).join(",")}});
        }`;
    const old = ["Mb", "PH", "R1", "Z6", "_X", "i4", "it", "yI"];
    const current = ["M", "P", "R", "U", "Z", "_", "i", "y"];
    const table = [
        factory("legacy", "aFoA", old),
        factory("client", "aFoA", current),
        factory("moved", "M8ny", [...current, "N"]),
        factory(
            "missing",
            "aFoA",
            current.filter((name) => name !== "R"),
        ),
        factory("decoy", "M8ny", [...current, "unrelated"]),
        factory("dynamic", "M8ny", [...current, "[key]"]),
    ];
    const source = `export const __webpack_modules__={${table.join(",")}};`;
    const known = new Set(["missing", "dynamic"]);
    const { factories, unresolved } = parseResource(chunk, source, known, false);
    assert.deepEqual(unresolved, []);
    assert.deepEqual(
        factories.filter(({ roles }) => roles.includes("cloudAttempts")).map(({ id }) => id),
        ["legacy", "client", "moved"],
    );
    assert.deepEqual(factories.find(({ id }) => id === "missing")?.roles, []);
    const dynamic = factories.find(({ id }) => id === "dynamic");
    assert.deepEqual(dynamic.roles, []);
    assert.equal(dynamic.unresolved[0].reason, "dynamic export name");
    assert.deepEqual(factories.find(({ id }) => id === "moved")?.dependencies, ["M8ny"]);
});

test("worker state alone cannot identify an unparsed Work module", async () => {
    const { parseResource } = await import("./composer-build-syntax.mjs");
    const worker = `
        const a=m.b(m.u,e=>!1),b=m.b(m.u,e=>null);
        function update(id,{get:t}){let k=t(b,id)??id;return null!=k&&t.set(a,k,true)}
    `;
    const parse = (source) => parseResource("worker.mjs", source, new Set(), false);
    assert.deepEqual(parse(worker).unresolved, []);
    const unrecognized = parse(worker + "n.d(t,{},{R:a,P:b});");
    assert.equal(unrecognized.unresolved[0].reason, "no recognized __webpack_modules__ table");
});
