import assert from "node:assert/strict";
import { test } from "node:test";
import { decideInteraction, type InteractionState } from "./interaction.js";

test("Escape goes to one inner interaction before the visible surface", () => {
    const focused = { surface: "focus", edit: "inline" } as const;
    const owner = (state: InteractionState) => decideInteraction(state, "escape").owner;
    assert.equal(owner({ ...focused, popup: "native-popup" }), "native-popup");
    assert.equal(owner(focused), "inline");
    assert.equal(owner({ surface: "drawer", edit: "editor", popup: "board-popup" }), "board-popup");
    assert.equal(owner({ surface: "drawer", edit: "editor" }), "editor");
    assert.deepEqual(decideInteraction({ surface: "drawer", edit: "saving" }, "escape"), {
        owner: "saving",
        allowed: false,
    });
    for (const surface of ["focus", "conversation", "drawer", "board", "native"] as const)
        assert.equal(owner({ surface }), surface);
});

test("editing or awaiting a receipt vetoes actions even when the mode menu is open", () => {
    for (const edit of ["inline", "editor", "saving"] as const) {
        for (const action of [
            "switch-mode",
            "collapse",
            "open-conversation",
            "close-conversation",
            "toggle-focus",
            "native-navigation",
            "native-search",
        ] as const) {
            for (const surface of ["drawer", "native", "focus", "conversation"] as const)
                assert.deepEqual(
                    decideInteraction({ surface, edit, popup: "native-popup" }, action),
                    { owner: edit, allowed: false },
                );
        }
    }
});

test("an active conversation retains its native menu and protects its parent drawer", () => {
    for (const surface of ["focus", "conversation"] as const) {
        for (const action of ["switch-mode", "collapse", "open-conversation"] as const)
            assert.deepEqual(decideInteraction({ surface }, action), {
                owner: surface,
                allowed: false,
            });
        assert.equal(decideInteraction({ surface }, "native-search").allowed, true);
        assert.equal(decideInteraction({ surface }, "toggle-focus").allowed, true);
        assert.equal(
            decideInteraction({ surface }, "close-conversation").allowed,
            surface === "conversation",
        );
    }
    for (const surface of ["drawer", "board"] as const) {
        for (const action of ["native-search", "native-navigation"] as const)
            assert.deepEqual(decideInteraction({ surface }, action), {
                owner: surface,
                allowed: false,
            });
        for (const action of ["switch-mode", "collapse", "open-conversation"] as const)
            assert.equal(decideInteraction({ surface }, action).allowed, true);
    }
    for (const action of ["native-navigation", "native-search", "switch-mode", "escape"] as const)
        assert.deepEqual(decideInteraction({ surface: "native" }, action), {
            owner: "native",
            allowed: true,
        });
});

test("an enhanced sidebar popup owns Escape and suppresses app shortcuts without a drawer", () => {
    const sidebar = { surface: "native", popup: "board-popup" } as const;
    assert.deepEqual(decideInteraction(sidebar, "escape"), { owner: "board-popup", allowed: true });
    for (const action of ["native-search", "native-navigation"] as const)
        assert.deepEqual(decideInteraction(sidebar, action), {
            owner: "board-popup",
            allowed: false,
        });
});
