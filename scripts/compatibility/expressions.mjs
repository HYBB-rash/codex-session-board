import assert from "node:assert/strict";
import { parseSync } from "oxc-parser";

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
    return names;
}

export function projection(code, site, sample, previous) {
    const call = expression(code);
    assert.equal(call.type, "CallExpression");
    assert.equal(call.callee.type, "Identifier");
    assert.equal(call.callee.name, "mappedExports");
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
    const json = JSON.stringify;
    return `mappedExports(modules, ${json(sample.id)}, ${json(markers)}, ${json(names)}, true)`;
}

function compare(node, env) {
    const platform = node.left.type === "MemberExpression" && literal(node.right) === "linux";
    const build =
        node.left.name === "build" &&
        ["fedoraBuild", "windowsStoreBuild"].includes(node.right.name);
    assert(platform || build);
    assert(["===", "!=="].includes(node.operator));
    return (evaluate(node.left, env) === evaluate(node.right, env)) === (node.operator === "===");
}

function evaluate(node, env) {
    switch (node.type) {
        case "ParenthesizedExpression":
            return evaluate(node.expression, env);
        case "Identifier":
            assert(["build", "fedoraBuild", "windowsStoreBuild"].includes(node.name));
            return env[node.name];
        case "Literal":
            assert(["linux", "legacy"].includes(literal(node)));
            return node.value;
        case "MemberExpression":
            assert(
                !node.computed &&
                    node.object.type === "Identifier" &&
                    node.object.name === "window" &&
                    node.property.name === "__officialPlatform",
            );
            return env.platform;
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
    assert(/^[\w ._="()&|!?:'\n\t]+$/.test(code));
    const fedoraBuild = "fedora",
        windowsStoreBuild = "store";
    for (const build of [fedoraBuild, windowsStoreBuild, "other", "ambiguous-renderer", "legacy"]) {
        for (const platform of [undefined, "linux", "win32", "darwin", "unknown"]) {
            const legacy =
                build === windowsStoreBuild || (build === fedoraBuild && platform !== "linux");
            assert.equal(
                evaluate(ast, { build, platform, fedoraBuild, windowsStoreBuild }),
                legacy ? "legacy" : build,
                "renderer admission changed",
            );
        }
    }
    return code.trim();
}
