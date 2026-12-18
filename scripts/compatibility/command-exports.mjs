import assert from "node:assert/strict";
import { parseSync, Visitor } from "oxc-parser";

function functions({ source, shape }) {
    const { program, errors } = parseSync("registry.js", `(${source})`);
    assert.equal(errors.length, 0);
    const fn = program.body[0].expression.expression;
    assert.equal(fn.type, "FunctionExpression");
    const [, target, loader] = fn.params;
    const call = fn.body.body.at(-1).expression;
    assert.equal(call.type, "CallExpression");
    const {
        callee,
        arguments: [exports, getters, values],
    } = call;
    assert(callee.type === "MemberExpression" && !callee.computed && callee.property.name === "d");
    assert(
        loader.name &&
            callee.object.name === loader.name &&
            target.name &&
            exports.name === target.name,
    );
    assert(getters.type === "ObjectExpression" && !getters.properties.length);
    assert.equal(values.type, "ObjectExpression");
    const table = values.properties.map(({ computed, kind, key, value }) => {
        assert(!computed && kind === "init" && key.type === "Identifier");
        assert.equal(value.type, "FunctionExpression");
        assert.equal(shape[key.name], value.params.length);
        return { name: key.name, value };
    });
    assert.deepEqual(table.map((f) => f.name).sort(), Object.keys(shape).sort());
    return table;
}

function operations(fn) {
    const names = [];
    const visitor = new Visitor({
        CallExpression({ callee }) {
            names.push(
                callee.type === "MemberExpression" && !callee.computed ? callee.property.name : "?",
            );
        },
    });
    visitor.visit(fn);
    return names.join(" ");
}

function structure(fn) {
    const identifiers = new Map();
    return JSON.stringify(fn, function (key, value) {
        if (["start", "end", "raw"].includes(key)) return;
        if (
            value?.type !== "Identifier" ||
            (!this.computed && (key === "property" || key === "key"))
        )
            return value;
        if (!identifiers.has(value.name)) identifiers.set(value.name, identifiers.size);
        return identifiers.get(value.name);
    });
}

const roles = {
    aP: "some get ?",
    Zu: "has",
    zf: "get push set get lastIndexOf splice delete",
};

export function registryBindings(sample, previous) {
    const original = functions(previous);
    const target = functions(sample);
    const before = [],
        after = [];
    const names = {};
    for (const [role, calls] of Object.entries(roles)) {
        const identify = (table) => {
            const candidates = table.filter(({ value }) => operations(value) === calls);
            assert.equal(candidates.length, 1, `missing or ambiguous registry operation: ${role}`);
            return candidates[0];
        };
        const active = identify(target);
        names[role] = active.name;
        before.push(identify(original).value);
        after.push(active.value);
    }
    assert.equal(
        structure(after),
        structure(before),
        "changed registry operations or shared bindings",
    );
    return names;
}

export function checkCommands(names, sample, previous) {
    assert.deepEqual(names, registryBindings(sample, previous), "wrong registry operation");
}
