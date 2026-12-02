import assert from "node:assert/strict";
import test from "node:test";
import type { ThreadRef } from "./connection.js";
import { hostId, isThreadId, localHostId } from "./identity.js";
import { type MainConversation, trackMainConversation } from "./main-conversation.js";

const first = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
assert(isThreadId(first) && isThreadId(second));
const local = { hostId: localHostId, threadId: first };
const remoteHost = hostId("remote-ssh:fixture");
assert(remoteHost);
const remote = { hostId: remoteHost, threadId: first };
const other = { hostId: localHostId, threadId: second };

function fixture() {
    let account: string | undefined = "first";
    let view: { thread: ThreadRef | null; ready: boolean } = { thread: local, ready: true };
    let result: MainConversation | null = null;
    const pending = new Map<string, (value: string) => void>();
    const watch = trackMainConversation(
        () => account,
        () => view,
        (current) => {
            result = current;
        },
        (key) => new Promise((resolve) => pending.set(key, resolve)),
    );
    watch.refresh();
    return {
        current: () => result,
        changeAccount(next: string | undefined) {
            account = next;
            watch.refresh();
        },
        show(thread: ThreadRef | null, ready = thread !== null) {
            view = { thread, ready };
            watch.refresh();
        },
        async confirm(key: string) {
            const finish = pending.get(key);
            assert(finish);
            finish(`scope-${key}`);
            await Promise.resolve();
        },
        stop: watch.stop,
    };
}

test("only the rendered main conversation is published through rapid transitions", async () => {
    const watch = fixture();
    await watch.confirm("first");
    assert.deepEqual(watch.current(), { ...local, accountScope: "scope-first" });
    watch.show(other, false);
    assert.equal(watch.current(), null);
    watch.show(local);
    watch.show(other, false);
    watch.show(other);
    assert.deepEqual(watch.current(), { ...other, accountScope: "scope-first" });
    watch.show(null);
    assert.equal(watch.current(), null);
});

test("account changes retire the retained view and ignore late confirmations", async () => {
    const watch = fixture();
    await watch.confirm("first");
    watch.changeAccount(undefined);
    assert.equal(watch.current(), null);
    watch.changeAccount("intermediate");
    watch.changeAccount("final");
    await watch.confirm("final");
    assert.equal(watch.current(), null);
    watch.show(remote);
    assert.deepEqual(watch.current(), { ...remote, accountScope: "scope-final" });
    await watch.confirm("intermediate");
    assert.deepEqual(watch.current(), { ...remote, accountScope: "scope-final" });
    watch.changeAccount("unmounted");
    watch.show(other);
    watch.stop();
    await watch.confirm("unmounted");
    assert.equal(watch.current(), null);
});
