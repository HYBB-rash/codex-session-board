import assert from "node:assert/strict";
import { test } from "node:test";
import {
    stopWorkspaceWatch,
    workspaceNavigation,
    workspaceNavigationEvent,
    workspaceWatch,
} from "../extensions/desktop/conversation-route.js";
import type { NavigationChange, NavigationEvent } from "../navigation/contract.js";
import { followConversation } from "../navigation/examples/follow-conversation.js";
import { bindWorkspaceNavigation } from "./navigation-access.js";

function workspaceAnchor() {
    const element = new EventTarget();
    const attributes = new Map<string, string>();
    return Object.assign(element, {
        setAttribute: (key: string, value: string) => attributes.set(key, value),
        getAttribute: (key: string) => attributes.get(key) ?? null,
        removeAttribute: (key: string) => attributes.delete(key),
        publish(update: NavigationChange) {
            attributes.set(workspaceNavigation, JSON.stringify(update));
            element.dispatchEvent(new Event(workspaceNavigationEvent));
        },
    });
}

const target = { hostId: "local", threadId: "one", accountId: "account", userId: "user" };
const page = {
    kind: "conversation",
    conversation: { hostId: target.hostId, threadId: target.threadId },
} as const;

test("a released workspace ignores late opens and route events without touching the next mount", async () => {
    const anchor = workspaceAnchor();
    const nextAnchor = workspaceAnchor();
    let finish!: () => void;
    const dispatch = new Promise<void>((resolve) => {
        finish = resolve;
    });
    const scope = bindWorkspaceNavigation(anchor as unknown as HTMLElement, true, () => dispatch);
    const next = bindWorkspaceNavigation(nextAnchor as unknown as HTMLElement, true);
    let stops = 0;
    anchor.addEventListener(stopWorkspaceWatch, () => stops++);
    const updates: NavigationEvent[] = [];
    const stop = scope.navigation.subscribe((event) => updates.push(event));
    assert.equal(scope.navigation.status(target), "unavailable");
    const opening = scope.navigation.open(target);
    anchor.publish({ page, reason: "requested" });
    assert.equal(scope.navigation.status(target), "current");
    scope.stop("target-changed");
    scope.stop("closed");
    anchor.publish({ page, reason: "requested" });
    finish();
    assert.equal(await opening, "target-changed");
    assert.equal(await scope.navigation.open(target), "target-changed");
    assert.equal(scope.navigation.status(target), "target-changed");
    assert.deepEqual(updates, [
        { page: { kind: "unavailable" }, reason: "initial" },
        { page, reason: "requested" },
        { end: "target-changed" },
    ]);
    stop();
    stop();
    assert.equal(stops, 1);
    assert.equal(anchor.getAttribute(workspaceWatch), null);
    assert.equal(nextAnchor.getAttribute(workspaceWatch), next.id);
    assert.equal(await next.navigation.open(target), "unavailable");
    next.stop("closed");
    assert.equal(await next.navigation.open(target), "closed");
});

test("the independent consumer follows its target and releases on native navigation", () => {
    const anchor = workspaceAnchor();
    const { navigation, stop } = bindWorkspaceNavigation(anchor as unknown as HTMLElement, false);
    const events: string[] = [];
    const release = followConversation(navigation, (conversation) => {
        const host = "hostId" in conversation ? conversation.hostId : "cloud";
        events.push(`acquire ${host}`);
        return () => events.push(`release ${host}`);
    });
    anchor.publish({ page, reason: "requested" });
    anchor.publish({ page, reason: "requested" });
    anchor.publish({
        page: { ...page, conversation: { cloud: true, threadId: target.threadId } },
        reason: "requested",
    });
    anchor.publish({ page: { kind: "other" }, reason: "native-navigation" });
    anchor.publish({ page, reason: "requested" });
    release();
    stop("closed");
    assert.deepEqual(events, ["acquire local", "release local", "acquire cloud", "release cloud"]);
});

test("the independent consumer detaches after synchronous terminal delivery", () => {
    let detached = 0;
    const release = followConversation(
        {
            current: () => ({ kind: "unavailable" }),
            subscribe(listener) {
                listener({ end: "closed" });
                return () => detached++;
            },
        },
        () => assert.fail("closed subscription acquired a resource"),
    );
    release();
    assert.equal(detached, 1);
});

test("a collapsed drawer retires its route and cannot adopt a delayed open on re-entry", async () => {
    const anchor = workspaceAnchor();
    let finish!: () => void;
    const open = new Promise<void>((resolve) => {
        finish = resolve;
    });
    const scope = bindWorkspaceNavigation(anchor as unknown as HTMLElement, true, () => open);
    const first = scope.id;
    let stops = 0;
    anchor.addEventListener(stopWorkspaceWatch, () => stops++);
    const request = scope.navigation.open(target);
    scope.suspend();
    scope.suspend();
    assert.equal(stops, 1);
    assert.equal(anchor.getAttribute(workspaceWatch), null);
    assert.equal(await scope.navigation.open(target), "unavailable");
    anchor.publish({ page, reason: "initial" });
    assert.equal(scope.navigation.status(target), "unavailable");
    scope.resume();
    assert.notEqual(scope.id, first);
    assert.equal(anchor.getAttribute(workspaceWatch), scope.id);
    finish();
    assert.equal(await request, "closed");
    anchor.publish({ page, reason: "requested" });
    assert.equal(scope.navigation.status(target), "current");
    scope.stop("closed");
    scope.resume();
    assert.equal(stops, 2);
    assert.equal(anchor.getAttribute(workspaceWatch), null);
});
