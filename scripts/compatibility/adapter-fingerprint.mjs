import assert from "node:assert/strict";
import { sha256 } from "./workspace.mjs";

const quoted = /"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'/gu;
const projection =
    /(modeExports|mappedExports)\(modules,@(\d+),\[([@\d,]+)\],\{([@\w:,]+)\},true,?\)/gu;

function stringValue(raw) {
    if (raw.startsWith('"')) return JSON.parse(raw);
    const value = raw.slice(1, -1).replace(/\\.|"/gu, (part) => {
        if (part === "\\'") return "'";
        return part === '"' ? '\\"' : part;
    });
    return JSON.parse(`"${value}"`);
}

function entries(list) {
    return list.replace(/,$/, "").split(",");
}

function bindings(lines, sign) {
    const literals = [];
    const code = lines
        .filter((line) => line.startsWith(" ") || line.startsWith(sign))
        .map((line) => line.slice(1))
        .join("\n")
        .replace(quoted, (text) => `@${literals.push(text)}`)
        .replace(/\s+/gu, "");
    function read(token) {
        assert.match(token, /^@\d+$/);
        return stringValue(literals[Number(token.slice(1)) - 1]);
    }
    const results = [];
    for (const [, helper, id, list, fields] of code.matchAll(projection)) {
        const names = entries(fields).map((field) => {
            const [role, value, ...extra] = field.split(":");
            assert(!extra.length);
            return [role.startsWith("@") ? read(role) : role, read(value)];
        });
        results.push(
            JSON.stringify([helper, read(`@${id}`), entries(list).map(read).sort(), names.sort()]),
        );
    }
    return results;
}

function pieces(lines) {
    const chunks = [];
    let change = [];
    for (const line of [...lines, ""]) {
        if (/^[+-]/.test(line)) change.push(line);
        else if (change.length) {
            chunks.push(change);
            change = [];
        }
    }
    assert(chunks.length > 0, "missing source edits");
    return chunks;
}

export function fingerprints(path, section) {
    const [head, ...hunks] = section.split(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@.*$/gm);
    const changed = (line) => /^[+-]/.test(line);
    const names = head.split("\n").filter(changed);
    assert.deepEqual(names, [`--- a/${path}`, `+++ b/${path}`]);
    assert(hunks.length > 0, "missing source edits");
    const digest = (rows) => sha256(JSON.stringify([path, rows]));
    const keys = new Set([digest(section.split("\n").filter(changed))]);
    for (const hunk of hunks) {
        const lines = hunk.split("\n");
        const chunks = pieces(lines);
        const original = new Set(bindings(lines, "-"));
        const inserted = bindings(lines, "+").filter((binding) => !original.has(binding));
        if (inserted.length) {
            for (const binding of inserted) keys.add(digest(binding));
            continue;
        }
        for (const change of chunks)
            if (!change.some((line) => /^\+function (modeExports|mappedExports)\(/.test(line)))
                keys.add(digest([...names, ...change]));
    }
    return [...keys];
}
