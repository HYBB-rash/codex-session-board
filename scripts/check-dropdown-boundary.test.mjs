import assert from "node:assert/strict";
import test from "node:test";
import { dropdownBoundary } from "./check-dropdown-boundary.mjs";

test("direct native selection and business dependencies on dropdown internals are rejected", () => {
    for (const source of [
        "<template><select><option>One</option></select></template>",
        '<template><button role="menuitemradio">One</button></template>',
        '<script setup>document.createElement("select");</script>',
        '<script setup>const option = new Option("One", "one");</script>',
        "<script setup>const field = node as HTMLSelectElement;</script>",
        '<script setup>import { usePositionedMenu } from "./shared/positioned-menu";</script>',
    ])
        assert.notEqual(dropdownBoundary("src/ui/PrivatePicker.vue", source).length, 0, source);
    assert.match(
        dropdownBoundary(
            "src/ui/shared/selection.tsx",
            'import type { BoardSession } from "../session";',
        )[0],
        /business modules/,
    );
});

test("independent dialogs and content popovers can coexist with shared selections", () => {
    assert.deepEqual(
        dropdownBoundary(
            "src/ui/Content.vue",
            `
        <template><dialog><Selection /></dialog><div popover="auto" role="region" /></template>
        <script setup>import { Selection } from "./shared/selection";</script>
    `,
        ),
        [],
    );
});

test("shared selection text accepts its own catalog and rejects business copy", () => {
    const check = (name) =>
        dropdownBoundary("src/ui/shared/selection.tsx", `import {copy} from "../../i18n/${name}";`);
    assert.deepEqual(check("dropdown"), []);
    assert.match(check("browse")[0], /business modules/);
});
