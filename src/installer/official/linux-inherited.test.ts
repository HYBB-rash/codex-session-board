import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { linuxConnectionOwner, linuxOwnsPort } from "./linux-process.js";

const server = 9300001;
const child = 9300002;
const port = 32101;
const local = 32102;
const holder = (pid: number, fd: number) => `("app",pid=${pid},fd=${fd})`;
const alias = holder(child, 92);
const primary = holder(server, 92);
const socket = `users:(${primary}) uid:1000 ino:2042`;
const listener = `LISTEN 0 10 127.0.0.1:${port} 0.0.0.0:* ${socket}`;
const reply = `ESTAB 0 0 127.0.0.1:${port} 127.0.0.1:${local} ${socket}`;
const client = `ESTAB 0 0 127.0.0.1:${local} 127.0.0.1:${port} users:(${holder(process.pid, 91)}) ino:2041`;
const pair = [reply, client].join("\n");
const inherited = (listing: string, extra = alias) =>
    listing.replace(primary, `${extra},${primary}`);

function sockets(t: TestContext, code = "ENOENT") {
    const load = createRequire(__filename);
    const queue: string[] = [];
    const kernel = t.mock.method(
        load("node:child_process"),
        "execFileSync",
        () => queue.shift() ?? "",
    );
    t.mock.method(load("node:fs"), "readlinkSync", (file: string) => {
        if (file.startsWith(`/proc/${child}/`))
            throw Object.assign(new Error("expired duplicate"), { code });
        const fd = Number(file.split("/").at(-1));
        return `socket:[${fd + 1950}]`;
    });
    return (first: string, second: string, listen = false, pinned = true) => {
        queue.splice(0, queue.length, first, second);
        kernel.mock.resetCalls();
        const result = listen
            ? linuxOwnsPort(port, server)
            : linuxConnectionOwner(server, port, pinned ? local : undefined);
        return [result, kernel.mock.callCount()];
    };
}

test("a disappearing shared descriptor requires a second full proof of the original listener and peer pair", (t) => {
    const check = sockets(t);
    assert.deepEqual(check(inherited(listener), listener, true), [true, 2]);
    assert.deepEqual(check(inherited(pair), pair), [true, 2]);
    assert.equal(check(inherited(pair), pair, false, false)[0], false);
    for (const source of [listener, pair]) {
        const listen = source === listener;
        for (const other of [
            "",
            inherited(source),
            source.replace(primary, holder(server, 93)).replace("ino:2042", "ino:2043"),
            source.replace(primary, holder(child, 92)),
            source.replace("127.0.0.1", "0.0.0.0"),
        ])
            assert.equal(check(inherited(source), other, listen)[0], false);
        assert.equal(check(inherited(source, holder(child, 93)), source, listen)[0], false);
        assert.equal(check(source.replace(primary, alias), source, listen)[0], false);
    }
    assert.equal(check(inherited(pair), reply)[0], false);
    assert.equal(
        check(inherited(pair), pair.replace("fd=91", "fd=94").replace("ino:2041", "ino:2044"))[0],
        false,
    );
});

test("access denial on another owner cannot become a resample", (t) => {
    const check = sockets(t, "EACCES");
    assert.deepEqual(check(inherited(listener), listener, true), [false, 1]);
    assert.deepEqual(check(inherited(pair), pair), [false, 1]);
});
