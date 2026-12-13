import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import observeNativeSubmit from "./native-composer-callback-fixture.cjs";
import { mark, until } from "./native-composer-cdp.mjs";
import { twoWindows } from "./native-composer-lifecycle.mjs";
import { readFirstTurn, unsent } from "./native-composer-requests.mjs";
import { prepareAttachments } from "./native-composer-settings.mjs";
import {
    call,
    editorText,
    evaluate,
    focus,
    press,
    pressEnter,
    ready,
    send,
    sendButton,
    type,
} from "./native-composer-ui.mjs";
import { prepareWorktree, proveWorktree } from "./native-composer-worktree.mjs";

export async function ordinarySend(scenario) {
    assert.equal(process.cwd(), "/home/tester/runtime");
    assert.ok(["ordinary", "enter", "windows", "worktree", "attachments"].includes(scenario));
    await ready();
    if (scenario === "windows") return twoWindows();
    const project = scenario === "worktree" ? await prepareWorktree() : undefined;
    const attachments = scenario === "attachments" ? await prepareAttachments() : undefined;
    const marker = `ordinary-first-turn-${randomUUID()}`;
    await focus();
    await type(`${marker}!`);
    await until(async () => (await editorText())?.includes(`${marker}!`), "native text entered");
    await press("Backspace", 8);
    await until(async () => (await editorText())?.endsWith(marker), "native text edited");
    await until(
        () => evaluate(`Boolean(${sendButton} && !${sendButton}.disabled)`),
        "ordinary send enabled",
    );
    await unsent(project);
    await call(observeNativeSubmit, "start");
    if (scenario === "enter") await pressEnter();
    else {
        const point = await evaluate(
            `(()=>{const rect=${sendButton}.getBoundingClientRect();return {x:rect.x+rect.width/2, y:rect.y+rect.height/2}})()`,
        );
        for (const type of ["mousePressed", "mouseReleased"])
            await send("Input.dispatchMouseEvent", {
                type,
                ...point,
                button: "left",
                clickCount: 1,
            });
    }
    const proof = await readFirstTurn(marker, project, attachments);
    assert.deepEqual(await call(observeNativeSubmit, "read"), [
        { type: scenario === "enter" ? "keydown" : "click", trusted: true },
    ]);
    if (scenario === "worktree") await proveWorktree(proof);

    mark("ordinary-delivered", { scenario, ...proof });
}
