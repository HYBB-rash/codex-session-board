import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { mark, until } from "./native-composer-cdp.mjs";
import { button, call, editor, evaluate, focus, send } from "./native-composer-ui.mjs";

const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
async function selectModelAndEffort() {
    const slider = `[...document.querySelectorAll('[role=slider]')].find(x=>x.checkVisibility())`;
    await button(process.env.APP_BUILD === "26.1209.32027" ? "6.3 Astra" : "6.2 Sol");
    await until(() => evaluate(`Boolean(${slider})`), "native model menu");
    await button("6.1 Sol");
    await until(
        () => evaluate("document.body.innerText.includes('6.1 Sol Light')"),
        "alternate model selected",
    );
    await evaluate(`${slider}.focus()`);
    for (const type of ["rawKeyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
            type,
            key: "ArrowRight",
            code: "ArrowRight",
            windowsVirtualKeyCode: 39,
        });
    await until(
        () => evaluate(`${slider}?.getAttribute('aria-valuenow') === '1'`),
        "medium effort selected",
    );
    await focus();
}

export async function prepareAttachments() {
    await selectModelAndEffort();
    await button("Add files and more");
    await sleep(350);
    await button("Plan mode");
    await until(
        () =>
            evaluate(
                `!![...document.querySelectorAll('button[aria-label="Plan"]')].find(x=>x.checkVisibility())`,
            ),
        "native Plan mode enabled",
    ).catch(async (error) => {
        mark("plan-diagnostic", await evaluate(`document.body.innerText`));
        throw error;
    });
    await focus();
    await call((base64) => {
        const editable = [
            ...document.querySelectorAll(".ProseMirror[contenteditable=true]"),
        ].findLast((x) => x.checkVisibility());
        const transfer = new DataTransfer();
        transfer.items.add(
            new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], "fixture.png", {
                type: "image/png",
            }),
        );
        editable.dispatchEvent(
            new ClipboardEvent("paste", {
                bubbles: true,
                cancelable: true,
                clipboardData: transfer,
            }),
        );
    }, png);
    const image = () =>
        evaluate(
            `[...document.querySelectorAll('img')].some(x=>x.checkVisibility() && /^(blob:|data:image)/.test(x.src))`,
        );
    await until(image, "visible native attached image");
    const fixture = "/home/tester/composer-fixture.txt";
    const fileBytes = "real file attachment in isolated profile";
    await writeFile(fixture, fileBytes, { flag: "wx" });
    const point = await evaluate(
        `(() => {const rect=${editor}.getBoundingClientRect();return {x:rect.x + rect.width/2, y:rect.y + rect.height/2}})()`,
    );
    for (const type of ["dragEnter", "dragOver", "drop"])
        await send("Input.dispatchDragEvent", {
            type,
            ...point,
            data: { items: [], files: [fixture], dragOperationsMask: 1 },
        });
    const fileChip = () =>
        evaluate(
            `Boolean(document.querySelector('button[aria-label="Remove composer-fixture.txt"]'))`,
        );
    await until(fileChip, "visible native file chip");
    await button("Remove composer-fixture.txt");
    await until(async () => !(await fileChip()), "native file chip removed");
    assert.ok(await image());
    for (const type of ["dragEnter", "dragOver", "drop"])
        await send("Input.dispatchDragEvent", {
            type,
            ...point,
            data: { items: [], files: [fixture], dragOperationsMask: 1 },
        });
    await until(fileChip, "native file chip reattached");
    mark("ordinary-attachments", { image: true, file: true, plan: true });
    return { png, file: fixture };
}
