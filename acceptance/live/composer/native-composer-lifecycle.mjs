import assert from "node:assert/strict";
import { connect, mark, openNativeWindow, targets, until } from "./native-composer-cdp.mjs";
import { unsent } from "./native-composer-requests.mjs";
import { call, editor, first, ready, target } from "./native-composer-ui.mjs";

export async function twoWindows() {
    await call(openNativeWindow);
    const other = await until(
        async () => (await targets()).find(({ id }) => id !== target.id),
        "second native window",
    );
    const second = connect(other);
    try {
        await ready(second);
        for (const [client, text] of [
            [first, "first native window draft"],
            [second, "second native window draft"],
        ]) {
            await client.send("Page.bringToFront");
            await client.evaluate(`${editor}.focus()`);
            await client.send("Input.insertText", { text });
            await until(
                async () => (await client.evaluate(`${editor}?.textContent`)) === text,
                "draft entered without submission",
            );
        }
        await first.send("Page.bringToFront");
        assert.equal(await first.evaluate(`${editor}.textContent`), "first native window draft");
        assert.equal(await second.evaluate(`${editor}.textContent`), "second native window draft");
        await unsent();
        mark("ordinary-windows", { windows: [target.id, other.id], unsent: true });
    } finally {
        second.close();
    }
}
