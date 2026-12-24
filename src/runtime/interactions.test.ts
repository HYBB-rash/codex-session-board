import assert from "node:assert/strict";
import test from "node:test";
import { decideInteraction } from "../navigation/interaction.js";
import { interactionState } from "./interactions.js";

test("a visible native composer popup owns Escape even when focus stays outside it", (t) => {
    let visible = true;
    let inert = false;
    const popup = {
        closest: (query: string) => (inert && query.includes("[inert]") ? {} : null),
        checkVisibility: () => visible,
    };
    const expandedSidebar = { closest: () => null, checkVisibility: () => true };
    const document = {
        querySelectorAll(query: string) {
            const selectors = query.split(/,\s*/);
            const matches = [];
            if (selectors.includes("[aria-expanded=true]")) matches.push(expandedSidebar);
            if (selectors.includes("[data-composer-overlay-floating-ui=true]")) matches.push(popup);
            return matches;
        },
    };
    const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
    Object.defineProperty(globalThis, "document", { value: document, configurable: true });
    t.after(() => {
        if (previous) Object.defineProperty(globalThis, "document", previous);
        else Reflect.deleteProperty(globalThis, "document");
    });

    const key = Object.assign(new Event("keydown"), { key: "Escape" }) as KeyboardEvent;
    for (const surface of ["conversation", "focus"] as const) {
        const owner = () => decideInteraction(interactionState(surface, null, key), "escape").owner;
        assert.equal(owner(), "native-popup");
        assert.deepEqual(interactionState(surface), { surface });
        inert = true;
        assert.equal(owner(), surface);
        inert = false;
        visible = false;
        assert.equal(owner(), surface);
        visible = true;
    }
    assert.deepEqual(interactionState("native", null, key), { surface: "native" });
});
