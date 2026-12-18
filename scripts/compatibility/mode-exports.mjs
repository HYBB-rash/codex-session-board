import assert from "node:assert/strict";
import { parseSync } from "oxc-parser";

function identifier(node) {
    assert.equal(node?.type, "Identifier", "unconfirmed selection binding");
    return node.name;
}

function property(node, object) {
    assert.equal(node.type, "MemberExpression");
    assert(!node.computed && !node.optional);
    assert.equal(identifier(node.object), object);
    return identifier(node.property);
}

function variable(statements, name) {
    const matches = statements
        .flatMap((x) => (x.type === "VariableDeclaration" ? x.declarations : []))
        .filter((x) => x.id?.name === name);
    assert.equal(matches.length, 1, "ambiguous mode variable");
    return matches[0].init;
}

function exportedAtom(factory, sample) {
    const entries = Object.keys(sample.shape).filter((name) => sample.shape[name] === "object");
    assert.equal(entries.length, 1, "ambiguous selection atom");
    const [name] = entries;
    const statements = factory.body.body;
    const [, target, loader] = factory.params;
    const declaration = statements.at(-1)?.expression;
    assert.equal(declaration?.type, "CallExpression");
    assert.equal(property(declaration.callee, identifier(loader)), "d");
    const [exports, getters, values] = declaration.arguments;
    assert.equal(identifier(exports), identifier(target));
    assert.equal(getters.type, "ObjectExpression");
    assert.equal(getters.properties.length, 0);
    assert.equal(values.type, "ObjectExpression");
    const matches = values.properties.filter(
        (p) => p.kind === "init" && !p.computed && p.key?.name === name,
    );
    assert.equal(matches.length, 1, "missing selection export");
    return variable(statements, identifier(matches[0].value));
}

function scopedPredicate(scope, select) {
    const body = select.body;
    assert.equal(body.type, "CallExpression");
    assert.equal(property(body.callee, identifier(scope)), "derived$");
    const [, read] = body.arguments;
    assert.equal(read.type, "ArrowFunctionExpression");
    return read.body;
}

function modePredicate(definition, kind) {
    assert.equal(definition.type, "CallExpression");
    const [, select] = definition.arguments;
    assert.equal(select.type, "ArrowFunctionExpression");
    const [scope, methods] = select.params;
    const host = kind === "host";
    assert.equal(select.params.length, host ? 1 : 2);
    const receiver = host ? scope : methods;
    assert.equal(receiver.type, "ObjectPattern");
    const getters = receiver.properties.filter((p) => p.key?.name === "get" && !p.computed);
    assert.equal(getters.length, 1);
    const branch = host ? hostPreference(select) : scopedPredicate(scope, select);
    assert.equal(branch.type, "ConditionalExpression");
    assert.equal(branch.consequent.value, "work");
    assert.equal(branch.alternate.value, "codex");
    const { test } = branch;
    assert.equal(test.type, "BinaryExpression");
    assert.equal(test.operator, "===", "changed native mode predicate");
    assert.equal(test.left.type, "CallExpression");
    assert.equal(identifier(test.left.callee), identifier(getters[0].value));
    assert.equal(test.left.arguments.length, 1);
    return [test.left.arguments[0], test.right];
}

function hostPreference(select) {
    assert.equal(select.body.type, "BlockStatement");
    const last = select.body.body.at(-1);
    assert.equal(last?.type, "ReturnStatement");
    return last.argument;
}

export function checkSelection([sample, , preference], kind = "scoped-client") {
    const { program, errors } = parseSync("mode.js", `(${sample.source})`);
    assert.equal(errors.length, 0);
    assert.equal(program.body.length, 1);
    const factory = program.body[0].expression.expression;
    assert(["FunctionExpression", "ArrowFunctionExpression"].includes(factory.type));
    const [selected, work] = modePredicate(exportedAtom(factory, sample), kind);
    const dep = identifier(selected.object);
    const binding = variable(factory.body.body, dep);
    assert.equal(binding.type, "CallExpression");
    assert.equal(identifier(binding.callee), identifier(factory.params[2]));
    assert.equal(binding.arguments.length, 1);
    assert.equal(binding.arguments[0].value, preference.id, "wrong preference module");
    const keys = [property(selected, dep), property(work, dep)];
    assert.notEqual(keys[0], keys[1]);
    for (const key of keys)
        assert.equal(preference.shape[key], "getter", "unknown preference field");
}
