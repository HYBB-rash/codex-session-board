import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { lookup, readEntry, sha256File, withArchive } from "../dist/installer/asar.js";
import { sha256 } from "../dist/installer/file-hash.js";
import { rpcModules } from "./compatibility/rpc-contract.mjs";
import {
    capabilityMarkers,
    markerLocations,
    parseResource,
    rolesFor,
} from "./composer-build-syntax.mjs";
import { sourceMaps, tools, writeView } from "./composer-build-views.mjs";

export const schemaVersion = 1;

function* entries(directory, prefix = "") {
    for (const name of Object.keys(directory.files).sort()) {
        const node = directory.files[name];
        const entry = `${prefix}${name}`;
        if ("files" in node) yield* entries(node, `${entry}/`);
        else yield { entry, unpacked: Boolean(node.unpacked) };
    }
}

function inspectBuild(resources, { platform, arch, distribution }) {
    const archives = { startup: "app.asar", renderer: "app.asar" };
    if (existsSync(join(resources, "webview.asar"))) archives.renderer = "webview.asar";
    const fingerprints = Object.fromEntries(
        [...new Set(Object.values(archives))].map((name) => [
            name,
            sha256File(join(resources, name)),
        ]),
    );
    const { version, main } = withArchive(join(resources, archives.startup), (archive) =>
        JSON.parse(readEntry(archive, "package.json")),
    );
    if (typeof version !== "string" || typeof main !== "string")
        throw new Error("app.asar package.json must declare version and main");
    return {
        build: {
            platform,
            arch,
            version,
            resources,
            sha256: sha256(JSON.stringify(fingerprints)),
            archives: fingerprints,
            distribution: distribution
                ? { path: resolve(distribution), sha256: sha256File(distribution) }
                : null,
        },
        archives,
        main: main.replace(/^\.\//, ""),
    };
}

function documentResource(archive, location, source, result, kind, records, out, build) {
    const { factories, unresolved, maps, structureSha256, exports = [], imports = [] } = result;
    const resource = {
        ...location,
        kind,
        sha256: sha256(source),
        sourceMaps: sourceMaps(archive, location.entry, maps),
        unresolved,
    };
    const standalone = kind !== "chunk";
    const subjects = standalone
        ? [
              {
                  id: null,
                  roles: [kind],
                  start: 0,
                  end: source.length,
                  structureSha256,
                  markers: markerLocations(source, 0, source.length),
                  exports,
                  dependencies: imports,
                  unresolved,
              },
              ...factories,
          ]
        : factories;
    for (const subject of subjects) {
        const record = {
            ...location,
            ...subject,
            sha256: sha256(source.slice(subject.start, subject.end)),
        };
        records.push({ ...record, view: writeView(out, build.sha256, record, source) });
    }
    return resource;
}

function assetCandidates(archive, assets, fromEntry, knownIds) {
    const candidates = new Map();
    for (const { entry, unpacked } of assets) {
        if (unpacked) continue;
        const source = readEntry(archive, entry).toString();
        const mayBeEntry = !entry.includes("/async/") && source.includes("__webpack_require__");
        if (!mayBeEntry && !rolesFor(source).length && !fromEntry?.test(source)) continue;
        const result = parseResource(entry, source, knownIds, false);
        if (result.rendererEntry || result.factories.length || result.unresolved.length)
            candidates.set(entry, result);
    }
    return candidates;
}

function factoryKeys(ids) {
    if (ids.size === 0) return;
    const alternation = [...ids].map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const quoted = `(?:"(?:${alternation})"|'(?:${alternation})')`;
    return new RegExp(
        `(?:^|[,{}])\\s*(?:${quoted}|(?:${alternation})|\\[\\s*${quoted}\\s*\\])\\s*[:(]`,
    );
}

function mainPage(archive) {
    const entry = "webview/index.html";
    const node = lookup(archive.header, entry);
    if (!node || "files" in node || node.unpacked)
        return { entry, unresolved: "page unavailable", scripts: [] };
    const html = readEntry(archive, entry).toString();
    const scripts = [
        ...html.matchAll(/<script\b[^<>]*\ssrc=(["'])(\/assets\/[^"']+)\1[^<>]*>/g),
    ].map((match) => ({
        entry: `webview${match[2]}`,
        start: match.index,
        end: match.index + match[0].length,
    }));
    return { entry, sha256: sha256(html), scripts };
}

function resourceKind(entry, result, page) {
    if (!result.rendererEntry) return "chunk";
    return page.scripts.some((script) => script.entry === entry)
        ? "rendererEntry"
        : "otherRendererEntry";
}

function inspectRenderer(archive, name, records, out, build, reference) {
    const directory = lookup(archive.header, "webview/assets");
    if (!directory || !("files" in directory))
        throw new Error(`${name} lacks a webview/assets directory`);
    const allAssets = [...entries(directory, "webview/assets/")];
    const assets = allAssets.filter(({ entry }) => /\.(?:m?js|cjs)$/.test(entry));
    const discovery = assetCandidates(archive, assets, undefined, new Set());
    const ids = new Set([
        ...rpcModules,
        ...[...discovery.values()].flatMap(({ factories }) => factories.map(({ id }) => id)),
        ...(reference?.records.flatMap(({ id }) => (id === null ? [] : [id])) ?? []),
    ]);
    const candidates = assetCandidates(archive, assets, factoryKeys(ids), ids);
    const rendererPage = mainPage(archive);
    const resources = [...candidates].map(([entry, result]) =>
        documentResource(
            archive,
            { archive: name, entry },
            readEntry(archive, entry).toString(),
            result,
            resourceKind(entry, result, rendererPage),
            records,
            out,
            build,
        ),
    );
    return {
        resources,
        rendererPage,
        assetCoverage: {
            scannedPackedJavaScript: assets.filter(({ unpacked }) => !unpacked).length,
            unpackedJavaScriptUnavailable: assets
                .filter(({ unpacked }) => unpacked)
                .map(({ entry }) => entry),
            sourceMapEntries: allAssets
                .filter(({ entry }) => entry.endsWith(".map"))
                .map(({ entry }) => entry),
        },
    };
}

function inspectStartup(archive, location, records, out, build) {
    const source = readEntry(archive, location.entry).toString();
    const result = parseResource(location.entry, source, new Set(), true);
    return documentResource(archive, location, source, result, "startup", records, out, build);
}

function roleEvidence(build, records, confirmations) {
    const reviewed = confirmations
        ? JSON.parse(readFileSync(confirmations, "utf8"))[build.sha256]
        : undefined;
    for (const { role, entry, id, sha256, basis } of reviewed ?? []) {
        const matches = records.filter(
            (record) =>
                record.entry === entry &&
                record.id === id &&
                record.sha256 === sha256 &&
                record.roles.includes(role),
        );
        if (matches.length !== 1 || typeof basis !== "string" || !basis.trim())
            throw new Error(
                `Manual confirmation requires one exact match and a basis: ${role} ${entry} ${id}`,
            );
        const [record] = matches;
        record.confirmations = { ...record.confirmations, [role]: basis };
    }
    return Object.fromEntries(
        Object.keys(capabilityMarkers).map((role) => {
            const candidates = records.filter((record) => record.roles.includes(role));
            const status = candidates.some((record) => record.confirmations?.[role])
                ? "manually-located"
                : candidates.length
                  ? "static-candidates"
                  : "unknown";
            return [role, { status, candidateCount: candidates.length }];
        }),
    );
}

export function buildIndex({
    resources,
    out,
    platform,
    arch,
    distribution,
    reference,
    confirmations,
}) {
    const { build, archives, main } = inspectBuild(resolve(resources), {
        platform,
        arch,
        distribution,
    });
    const records = [];
    const location = { archive: archives.startup, entry: main };
    const startup = withArchive(join(resources, archives.startup), (archive) =>
        inspectStartup(archive, location, records, out, build),
    );
    const {
        resources: renderer,
        rendererPage,
        assetCoverage,
    } = withArchive(join(resources, archives.renderer), (archive) =>
        inspectRenderer(archive, archives.renderer, records, out, build, reference),
    );
    const index = {
        schemaVersion,
        tools,
        build,
        referenceBuildSha256: reference?.build.sha256 ?? null,
        offsetUnit: "UTF-16 code units, zero-based, end exclusive",
        discovery: "packed ASAR, marker candidates and recognized factory keys",
        factoryDependencies:
            "direct factory scope only; nested loader references and aliases are unresolved",
        rendererPage,
        assetCoverage,
        roleEvidence: roleEvidence(build, records, confirmations),
        runtimeVerification: "required",
        resources: [startup, ...renderer],
        records,
    };
    mkdirSync(out, { recursive: true });
    const path = join(out, "index.json");
    writeFileSync(path, `${JSON.stringify(index, null, 2)}\n`);
    return {
        path,
        build,
        assetCoverage,
        resources: index.resources.length,
        records: records.length,
    };
}
