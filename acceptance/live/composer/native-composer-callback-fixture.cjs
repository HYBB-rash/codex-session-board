const assert = require("node:assert/strict");
const { join } = require("node:path");
const { existsSync } = require("node:fs");
const { networkInterfaces } = require("node:os");
assert.equal(process.env.HOME, "/home/tester");
assert.equal(process.cwd(), "/home/tester/runtime");
assert.ok(existsSync("/run/.containerenv"));
assert.ok(
    Object.values(networkInterfaces())
        .flat()
        .every((x) => x.internal),
);
const { patchEntries } = require("./dist/installer/asar.js");
const app = join(process.cwd(), "state/test-app/resources");
const { version } = require(join(app, "linux-package-metadata.json"));
const builds = {
    "26.1201.41126": {
        file: "816708.633a6d3bc7.js",
        direct: ["let H=(0,nb.K)(l),W=", "H", "W"],
        auto: ["let K=(0,nb.K)(e=>q({focusComposerAfterSubmit:", "q"],
    },
    "26.1123.101703": {
        file: "852088.50ab00f41d.js",
        direct: ["let K=(0,nx.K)(l),G=", "K", "G"],
        auto: ["let G=(0,nx.K)(e=>H({focusComposerAfterSubmit:", "H"],
    },
};
const { file, direct, auto } = builds[version];
function replace(source, anchor, replacement) {
    assert.equal(source.split(anchor).length, 2, `unique fixture observation point ${anchor}`);
    return source.replace(anchor, replacement);
}
function capture(type, owner, fn) {
    return `((globalThis.__composerLiveCallbacks??={})[${JSON.stringify(type)}]??=new Map()).set(${owner},${fn});`;
}
patchEntries(join(app, "app.asar"), [
    [
        `codex-enhancer-todo/${file}`,
        (bytes) => {
            let source = bytes.toString();
            const [prefix, fn, next] = direct;
            source = replace(
                source,
                prefix,
                `${prefix.slice(0, prefix.lastIndexOf(","))};${capture("annotation", "todoRoute", fn)}let ${next}=`,
            );
            source = replace(
                source,
                auto[0],
                `${capture("automatic", "c.enhancerTodoId??null", auto[1])}${auto[0]}`,
            );
            return Buffer.from(source);
        },
    ],
]);
