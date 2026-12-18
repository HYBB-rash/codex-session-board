import assert from "node:assert/strict";
import { test } from "node:test";
import { projection, rendererExpression } from "../../../scripts/compatibility/expressions.mjs";

const sample = {
    id: "atom",
    source: "selectPreference getRole isSelected",
    shape: { X: "object", Y: 1 },
};
const previous = { id: "atom", source: "old getRole isSelected" };
const input =
    'mappedExports(modules,"atom",["selectPreference","getRole","isSelected"],{lP:"X"},true)';

test("canonical projections contain only validated loaded factory data", () => {
    const result = projection(input, "mode", sample, previous);
    assert.equal(projection(result, "mode", sample, previous), result);
    assert.throws(() => projection(input, "mode", sample, sample));
    for (const code of [
        input.replace("X", "Y"),
        input.replace("true", "false"),
        input.replace("selectPreference", "missing"),
        input.replace("atom", "other"),
        input.replace("lP", "other"),
        input.replace("modules", "globalThis"),
        input.replace('"X"', "run()"),
        input.replace("true", "...f()"),
        input.replace("true", "true,undefined"),
        `${input}; throw 1`,
        `${input} || run()`,
        `${input} /* skip */`,
        "process.exit()",
    ])
        assert.throws(() => projection(code, "mode", sample, previous), code);
});

test("never alter platform, unknown build, store or ambiguous renderer handling", () => {
    for (const input of [
        "build",
        '"legacy"',
        'build === fedoraBuild ? build : "legacy"',
        'window.__officialPlatform === "linux" ? build : "legacy"',
        'build === windowsStoreBuild || (build === fedoraBuild && window.__officialPlatform !== "linux") ? "legacy" : build',
        "process.exit()",
        "build || run()",
        "build || (() => false)",
        'window.__officialPlatform = "linux"',
    ])
        assert.throws(() => rendererExpression(input), input);
});
