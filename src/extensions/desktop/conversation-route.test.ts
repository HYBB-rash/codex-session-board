import assert from "node:assert/strict";
import { test } from "node:test";
import {
    type ConversationRoute,
    type ConversationRouter,
    observeConversationRoute,
} from "./conversation-route.js";

const target = {
    accountId: "account",
    userId: "user",
    hostId: "local",
    threadId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const pathname = `/local/${target.threadId}`;
type Listener = Parameters<NonNullable<ConversationRouter["subscribe"]>>[0];

function fixture(search = "") {
    let listener: Listener | undefined;
    let stopped = 0;
    const router: ConversationRouter = {
        state: { location: { pathname, search } },
        subscribe(callback) {
            listener = callback;
            return () => stopped++;
        },
    };
    return {
        router,
        emit: (state: Parameters<Listener>[0]) => listener?.(state),
        stopped: () => stopped,
    };
}

test("native navigation invalidates a reused conversation even when the router returns to it", () => {
    const { router, emit, stopped } = fixture("?hostId=local");
    const routes: ConversationRoute[] = [];
    const stop = observeConversationRoute(router, target, (route) => routes.push(route));
    emit({ location: { pathname, search: "?hostId=local&view=related" } });
    emit({ location: { pathname, search: "?hostId=remote-ssh-discovered%3Aother" } });
    emit({ location: { pathname, search: "" } });
    assert.deepEqual(routes, ["current", "changed"]);
    stop?.();
    stop?.();
    assert.equal(stopped(), 1);
});

test("the native conversation route uses the exact resolved host and reports lost identity", () => {
    const hostId = "remote-control:peer";
    const { router, emit } = fixture(`?hostId=${encodeURIComponent(hostId)}`);
    const routes: ConversationRoute[] = [];
    const stop = observeConversationRoute(router, { ...target, hostId }, (route) =>
        routes.push(route),
    );
    emit({});
    assert.deepEqual(routes, ["current", "unavailable"]);
    stop?.();
    assert.equal(observeConversationRoute({}, target, assert.fail), undefined);
});
