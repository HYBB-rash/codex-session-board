import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import { linuxConnectionOwner } from "./linux-process.js";

const server = 9300001;
const port = 31001;
const local = 31002;
const probe = 31003;

function endpoint(from: number, to: number, inode: number, pid?: number, fd = inode) {
    const owner = pid ? `users:(("app",pid=${pid},fd=${fd}))` : "";
    return `ESTAB 0 0 127.0.0.1:${from} 127.0.0.1:${to} ${owner} ino:${inode}`;
}

const client = endpoint(local, port, 91, process.pid);
const reply = endpoint(port, local, 92, server);
const page = [client, reply];
const expired = endpoint(port, probe, 93, server);

function sample(t: TestContext, filters: string[] = []) {
    const load = createRequire(__filename);
    const listings: string[] = [];
    const kernel = t.mock.method(
        load("node:child_process"),
        "execFileSync",
        (_file: string, [, filter]: [string, string]) => {
            filters.push(filter);
            return listings.shift() ?? "";
        },
    );
    t.mock.method(load("node:fs"), "readlinkSync", (file: string) => {
        const fd = Number(file.split("/").at(-1));
        if (fd === 93 || fd === 95)
            throw Object.assign(new Error("closed"), { code: fd === 93 ? "ENOENT" : "EACCES" });
        return `socket:[${fd}]`;
    });
    return (first: string[], second: string[] = page, clientPort: number | undefined = local) => {
        listings.splice(0, listings.length, first.join("\n"), second.join("\n"));
        kernel.mock.resetCalls();
        const result = linuxConnectionOwner(server, port, clientPort);
        return [result, kernel.mock.callCount()];
    };
}

test("Linux resamples an unrelated discovery socket only when the original page remains fully paired", (t) => {
    const check = sample(t);
    assert.deepEqual(check(page), [true, 1]);
    for (const transient of [
        expired,
        endpoint(port, probe, 0),
        endpoint(port, probe, 94),
        endpoint(port, probe, 96, server, 97),
    ]) {
        assert.deepEqual(check([transient, ...page]), [true, 2]);
        assert.deepEqual(check([...page, transient], [...page, transient]), [false, 2]);
        assert.deepEqual(check([...page, transient], []), [false, 2]);
    }
});

test("a newly accepted peer needs a verified descriptor for the same kernel socket", (t) => {
    const check = sample(t);
    const accepted = endpoint(port, probe, 94);
    const known = endpoint(port, probe, 94, server);
    assert.deepEqual(check([accepted, ...page], [...page, known]), [true, 2]);
    for (const other of [
        endpoint(port, probe, 99, server),
        endpoint(port, probe, 94, server, 96),
        endpoint(port, probe, 94, server + 1),
    ])
        assert.deepEqual(check([accepted, ...page], [...page, other]), [false, 2]);
});

test("Linux refuses to retry a missing page, different holder, unreadable descriptor or invalid peer", (t) => {
    const check = sample(t);
    for (const invalid of [
        [client, endpoint(port, local, 93, server)],
        [endpoint(local, port, 93, process.pid), reply],
        [client, endpoint(port, local, 98)],
        [client, endpoint(port, local, 0)],
        [...page, expired.replace(" ino:93", "")],
        [reply],
        [client],
        [...page, reply],
        [...page, client],
        [...page, endpoint(port, probe, 93, process.pid + 1)],
        [...page, endpoint(port, probe, 95, server)],
        [...page, endpoint(probe, port, 98, process.pid), expired],
    ])
        assert.deepEqual(check(invalid), [false, 1]);
    assert.deepEqual(check([...page, expired], page, probe), [false, 1]);
});

test("Linux cannot use a new socket on the same page port to clear a torn sample", (t) => {
    const check = sample(t);
    for (const changed of [
        [client, endpoint(port, local, 96, server)],
        [endpoint(local, port, 97, process.pid), reply],
        [client, reply, endpoint(port, probe, 98, server)],
        [client, reply, endpoint(port, probe + 1, 94)],
        [client, reply, endpoint(port, probe + 1, 99, process.pid + 1)],
    ])
        assert.deepEqual(check([...page, expired], changed), [false, 2]);
});

test("the second Linux sample includes every original peer together with both endpoints of the page", (t) => {
    const filters: string[] = [];
    const check = sample(t, filters);
    const second = endpoint(port, probe + 1, 94);
    const other = endpoint(port, probe + 2, 99, server);
    assert.deepEqual(check([expired, client, reply, second, other], [...page, other]), [true, 2]);
    const [request, confirmation] = filters;
    assert.ok(confirmation);
    assert.equal(request, `( sport = :${port} or dport = :${port} )`);
    for (const endpointPort of [port, local, probe, probe + 1, probe + 2]) {
        assert.ok(
            confirmation.includes(`( sport = :${endpointPort} or dport = :${endpointPort} )`),
        );
    }
});
