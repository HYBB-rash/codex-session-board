import assert from "node:assert/strict";
import { parseSync } from "oxc-parser";
import { checkCommands } from "./command-exports.mjs";

function expression(code) {
    assert(typeof code === "string" && code.length < 1500);
    const parsed = parseSync("binding.js", code);
    assert.equal(parsed.errors.length + parsed.comments.length, 0);
    const [statement, ...extra] = parsed.program.body;
    assert.equal(extra.length, 0);
    assert.equal(statement.type, "ExpressionStatement");
    return statement.expression;
}

function literal(node) {
    assert.equal(node.type, "Literal");
    assert.equal(typeof node.value, "string");
    return node.value;
}

const exportsBySite = { mode: { lP: "object" }, commands: { aP: 2, Zu: 1, zf: 3 } };

function mappings(node, site, shape) {
    assert.equal(node.type, "ObjectExpression");
    const contract = exportsBySite[site];
    assert.equal(node.properties.length, Object.keys(contract).length);
    const names = Object.fromEntries(
        node.properties.map(({ key, value, kind, computed }) => {
            assert(kind === "init" && !computed);
            const name = key.type === "Identifier" ? key.name : literal(key);
            const native = literal(value);
            assert(Object.hasOwn(contract, name) && Object.hasOwn(shape, native));
            assert.equal(shape[native], contract[name], `wrong native export shape for ${name}`);
            return [name, native];
        }),
    );
    assert.deepEqual(Object.keys(names).sort(), Object.keys(contract).sort());
    return Object.fromEntries(Object.keys(contract).map((key) => [key, names[key]]));
}

export function projection(code, site, sample, previous) {
    const call = expression(code);
    assert.equal(call.type, "CallExpression");
    assert.equal(call.callee.type, "Identifier");
    assert.equal(call.callee.name, "modeExports");
    assert.equal(call.arguments.length, 5);
    const [modules, id, list, properties, cached] = call.arguments;
    assert(modules.type === "Identifier" && modules.name === "modules");
    assert(cached.type === "Literal" && cached.value === true, "cache-only lookup required");
    assert.equal(literal(id), sample.id);
    assert.equal(list.type, "ArrayExpression");
    const markers = list.elements.map(literal);
    assert(markers.length >= 3 && markers.length <= 12 && new Set(markers).size === markers.length);
    for (const marker of markers)
        assert(
            marker.length >= 2 && marker.length <= 120 && sample.source.includes(marker),
            "marker not found in confirmed factory",
        );
    assert(
        sample.id !== previous.id || markers.some((s) => !previous.source.includes(s)),
        "indistinguishable from old factory",
    );
    const names = mappings(properties, site, sample.shape);
    if (site === "commands") checkCommands(names, sample, previous);
    if (site === "mode")
        assert.equal(
            Object.values(sample.shape).filter((s) => s === "object").length,
            1,
            "ambiguous selection atom",
        );
    const json = JSON.stringify;
    return `modeExports(modules, ${json(sample.id)}, ${json(markers.toSorted())}, ${json(names)}, true)`;
}

function operand(node) {
    if (node.type === "Literal") return JSON.stringify(literal(node));
    if (node.type === "Identifier") return node.name;
    assert(node.type === "MemberExpression" && !node.computed && !node.optional);
    assert(node.object.type === "Identifier" && node.property.type === "Identifier");
    return `${node.object.name}.${node.property.name}`;
}

function compare(node, env) {
    assert(["===", "!=="].includes(node.operator));
    const pair = [operand(node.left), operand(node.right)].sort().join(" ");
    const predicates = {
        "build fedoraBuild": env.build === "fedora",
        "build windowsStoreBuild": env.build === "store",
        '"linux" window.__officialPlatform': env.linux,
        '"app://-" location.origin': env.official,
        "window window.top": env.top,
    };
    assert(Object.hasOwn(predicates, pair), `unsupported comparison: ${pair}`);
    return predicates[pair] === (node.operator === "===");
}

function evaluate(node, env) {
    switch (node.type) {
        case "ParenthesizedExpression":
            return evaluate(node.expression, env);
        case "Identifier":
            assert.equal(node.name, "build");
            return env.build;
        case "Literal":
            assert.equal(literal(node), "legacy");
            return node.value;
        case "ConditionalExpression": {
            const yes = evaluate(node.consequent, env),
                no = evaluate(node.alternate, env);
            return evaluate(node.test, env) ? yes : no;
        }
        case "BinaryExpression":
            return compare(node, env);
        case "LogicalExpression": {
            const left = evaluate(node.left, env),
                right = evaluate(node.right, env);
            switch (node.operator) {
                case "&&":
                    return left && right;
                case "||":
                    return left || right;
            }
        }
    }
    throw new Error("unsupported renderer expression");
}

export function rendererExpression(code) {
    const ast = expression(code);
    assert(/^[\w ._="()&|!?:'/\n\t-]+$/.test(code));
    for (const build of ["fedora", "store", "other", "ambiguous-renderer", "legacy"]) {
        for (let i = 0; i < 8; i++) {
            const linux = Boolean(i & 1),
                official = Boolean(i & 2),
                top = Boolean(i & 4);
            const legacy = build === "store" || (build === "fedora" && !(linux && official && top));
            assert.equal(
                evaluate(ast, { build, linux, official, top }),
                legacy ? "legacy" : build,
                "renderer admission changed",
            );
        }
    }
    return code.trim();
}
