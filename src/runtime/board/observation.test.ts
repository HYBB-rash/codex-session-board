import assert from "node:assert/strict";
import test from "node:test";
import { localHostId } from "../../extensions/desktop/identity.js";
import { observeBoardChanges } from "./observation.js";

test("the current renderer coalesces native wakes, understands nested IDs and releases pending callbacks", async (context) => {
    context.mock.timers.enable({ apis: ["setTimeout"] });
    const scope = new AbortController();
    const events: string[] = [];
    const id = crypto.randomUUID();
    const observer = observeBoardChanges(
        {
            notice(host, thread, side) {
                assert.equal(host, localHostId);
                assert.equal(id, thread);
                events.push(side ? "side" : "turn");
            },
            directoryChanged() {
                events.push("catalog");
            },
            replyNotice() {
                events.push("reply");
            },
            sideIndicatorChanged(thread) {
                assert.equal(thread, id);
                events.push("hint");
                return true;
            },
            taskChanged(_host, key) {
                return key === "watch";
            },
            async reconcile(tick) {
                events.push(tick ? "tick" : "wake");
            },
        },
        scope.signal,
        (error) => assert.fail(String(error)),
    );
    const changed = (method: string, params: object = { threadId: id }) =>
        observer.changed({ method, hostId: localHostId, params });
    changed("thread/started", { thread: { id } });
    changed("turn/started");
    changed("thread/status/changed");
    changed("turn/completed");
    changed("serverRequest/resolved");
    changed("codex/event/thread_rolled_back");
    changed("thread/archived");
    context.mock.timers.tick(60);
    assert.deepEqual(events, [
        "catalog",
        "side",
        "side",
        "reply",
        "side",
        "turn",
        "reply",
        "turn",
        "catalog",
        "reply",
        "turn",
        "wake",
    ]);
    events.length = 0;
    changed("item/agentMessage/delta");
    changed("fs/changed", { watchId: "old", changedPaths: ["a"] });
    context.mock.timers.tick(100);
    assert.deepEqual(events, []);
    observer.sideIndicatorChanged("invalid");
    observer.sideIndicatorChanged(id);
    changed("fs/changed", { watchId: "watch", changedPaths: ["a"] });
    context.mock.timers.tick(60);
    observer.tick();
    changed("turn/started");
    scope.abort();
    changed("turn/started");
    observer.tick();
    context.mock.timers.tick(100);
    observer.sideIndicatorChanged(id);
    assert.deepEqual(events, ["hint", "wake", "tick", "side"]);
});
