import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix } from "node:path";
import { lookup, readEntry } from "../dist/installer/asar.js";
import { sha256 } from "../dist/installer/file-hash.js";
import { markerLocations } from "./composer-build-syntax.mjs";

const require = createRequire(import.meta.url);
const formatter = require.resolve("@biomejs/biome/bin/biome");

export const tools = {
    parser: `oxc-parser ${require("oxc-parser/package.json").version}`,
    formatter: `Biome ${require("@biomejs/biome/package.json").version}`,
};

function mapStatus(bytes) {
    const { version, mappings, sources, sourcesContent, sections } = JSON.parse(bytes);
    if (version !== 3) return "invalid";
    if (Array.isArray(sections)) return "indexed-map-unchecked";
    if (typeof mappings !== "string" || !Array.isArray(sources)) return "invalid";
    if (
        mappings &&
        sources.length &&
        sources.every((_, i) => typeof sourcesContent?.[i] === "string")
    )
        return "contains-original-source";
    return "original-source-content-unavailable";
}

function mapContent(archive, entry, reference) {
    if (reference.startsWith("data:")) {
        const inline = /^data:application\/json(?:;charset=[^;,]+)?(;base64)?,(.*)$/i.exec(
            reference,
        );
        if (!inline) return { status: "unsupported-inline-reference" };
        const bytes = inline[1]
            ? Buffer.from(inline[2], "base64")
            : Buffer.from(decodeURIComponent(inline[2]));
        return { status: mapStatus(bytes), sha256: sha256(bytes) };
    }
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(reference))
        return { status: "external-reference-unchecked" };
    const path = posix.join(posix.dirname(entry), decodeURIComponent(reference));
    const node = lookup(archive.header, path);
    if (!node || "files" in node || node.unpacked) return { status: "absent-from-archive", path };
    const bytes = readEntry(archive, path);
    return { status: mapStatus(bytes), path, sha256: sha256(bytes) };
}

export function sourceMaps(archive, entry, references) {
    return references.map((reference) => {
        const location = reference.startsWith("data:") ? "inline" : reference;
        try {
            return { reference: location, ...mapContent(archive, entry, reference) };
        } catch {
            return { reference: location, status: "unreadable-or-invalid" };
        }
    });
}

function formattedView(source) {
    const result = spawnSync(
        process.execPath,
        [formatter, "format", "--stdin-file-path=composer-renderer.js", "--vcs-enabled=false"],
        { input: source, encoding: "utf8", maxBuffer: Math.max(512 * 1024, source.length * 15) },
    );
    return result.status === 0 && result.stdout ? result.stdout : undefined;
}

export function writeView(out, buildHash, record, source) {
    const { archive, entry, id, start, end, markers } = record;
    const raw = source.slice(start, end);
    const wrapped = id === null ? raw : `({${raw}});`;
    const formatted = formattedView(wrapped);
    const text = formatted ?? wrapped;
    const banner = `// ${archive}:${entry} [${start},${end}) UTF-16, factory ${id ?? "(whole resource)"}\n`;
    const filename = `views/${buildHash}/${sha256(JSON.stringify([archive, entry, start, end]))}.js`;
    const viewMarkers = markerLocations(text, 0, text.length);
    const markerOffsets = Object.fromEntries(
        Object.entries(markers).flatMap(([marker, offsets]) => {
            const view = viewMarkers[marker];
            if (view?.length !== offsets.length) return [];
            return [
                [
                    marker,
                    view.map((offset, index) => ({
                        view: offset + banner.length,
                        original: offsets[index],
                    })),
                ],
            ];
        }),
    );
    mkdirSync(dirname(join(out, filename)), { recursive: true });
    writeFileSync(join(out, filename), banner + text);
    return { filename, formatted: formatted !== undefined, markerOffsets };
}
