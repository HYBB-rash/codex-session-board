import assert from "node:assert/strict";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { desktopWorldSource } from "../../dist/extensions/desktop/world-source.js";
import { windowRpcSource } from "../../dist/runtime/window-rpc.js";
import { cloudFixture } from "./cloud-fixture.mjs";
import { requestIdentity, verifyCompletion } from "./compatibility/held-turn.mjs";
import {
    connect,
    model,
    modelSeen,
    seedIdentity,
    seedWindowPlatform,
    targets,
    until,
} from "./composer/native-composer-cdp.mjs";

const app = connect(await until(async () => (await targets())[0], "renderer"));
const call = (request) => app.evaluate(windowRpcSource(request));
const root = join(process.env.HOME, "isolated-project");

function trustEmptyFolder(path) {
    const dialogs = [...document.querySelectorAll('[role="dialog"],dialog')].filter(
        (dialog) => dialog.checkVisibility() && dialog.innerText.split("\n").includes(path),
    );
    if (!dialogs.length) return false;
    const trust = [...dialogs[0].querySelectorAll("button")].filter(
        (button) => button.checkVisibility() && button.innerText.trim() === "Trust folder",
    );
    if (dialogs.length !== 1 || trust.length !== 1) throw Error("Ambiguous project dialog");
    trust[0].click();
    return true;
}

async function createProject(run) {
    assert.equal(process.env.CODEX_HOME, join(process.env.HOME, "codex"));
    await mkdir(root);
    assert.deepEqual(await readdir(root), []);
    const create = run({
        kind: "project-registry",
        action: "create",
        name: "Isolated local draft",
        roots: [root],
    });
    await until(
        () => Promise.race([create, app.call(trustEmptyFolder, root)]),
        "project or folder trust",
    );
    const project = await create;
    assert.equal(project.hostId, "local");
    assert.deepEqual(project.roots, [root]);
    assert(project.id);
    return project.id;
}

function projectState(load, threadId) {
    const { scope } = load("iDH4").l();
    const projects = load("ndjw");
    return {
        draft: scope.get(load("V3rO").R, "new-conversation"),
        projects: Object.keys(scope.get(projects.G)),
        assignment: threadId && scope.get(projects.W)?.[threadId],
        roots: threadId && scope.get(projects.a, threadId),
    };
}
const state = (threadId) => app.evaluate(cloudFixture(projectState, JSON.stringify(threadId)));

async function submit(run, draftId) {
    const editor = `[...document.querySelectorAll('.ProseMirror[contenteditable="true"]')].find(x=>x.checkVisibility())`;
    const send = `[...document.querySelectorAll('button[aria-label="Send"]')].find(x=>x.checkVisibility()&&!x.disabled)`;
    await until(() => app.evaluate(`!!${editor}`), "native editor");
    await app.evaluate(`${editor}.focus()`);
    const prompt = `draft-${crypto.randomUUID()}`;
    await app.send("Input.insertText", { text: prompt });
    await until(() => app.evaluate(`!!${send}`), "send");
    const draft = run({ kind: "draft", draftId });
    await app.evaluate(`${send}.click()`);
    const id = await Promise.race([draft, delay(15000, null, { ref: false })]);
    assert(id, "missing native draft binding");
    const local = (await call()).find((row) => row.hostId === "local");
    const read = () =>
        call({
            ...local,
            method: "thread/read",
            params: { threadId: id, includeTurns: true },
            timeoutMs: 8000,
        });
    await verifyCompletion(async () => {
        const { thread } = await read();
        assert.equal(thread.id, id);
        assert.equal(thread.cwd, root);
        assert.equal(thread.turns.length, 1);
        return thread.turns[0];
    });
    const { thread } = await read();
    assert.equal(thread.turns.length, 1);
    const expected = [{ threadId: id, turnId: thread.turns[0].id }];
    const sent = modelSeen.filter(({ input }) =>
        input.some(
            ({ role, content }) =>
                role === "user" &&
                content?.some((part) => part.type === "input_text" && part.text.trim() === prompt),
        ),
    );
    assert.deepEqual(sent.map(requestIdentity), expected);
    assert.deepEqual(
        modelSeen.map(requestIdentity).filter((row) => row.threadId === id),
        expected,
    );
    return expected[0];
}

try {
    const account = await seedIdentity(app, false, "en-US", { localTurn: true });
    await seedWindowPlatform(app);
    const run = (command) =>
        app.evaluate(desktopWorldSource({ ...account, hostId: "local", ...command }));
    const projectId = await createProject(run);
    await until(async () => (await state()).projects.includes(projectId), "registered project");
    const before = await state();
    const { draftId } = await run({ kind: "new", projectId, roots: [root] });
    assert.match(draftId, /^client-new-thread:/);
    assert.notEqual(draftId, before.draft);
    assert.equal((await state()).draft, draftId);
    const { threadId, turnId } = await submit(run, draftId);
    const after = await until(async () => {
        const current = await state(threadId);
        return current.assignment && current;
    }, "native project assignment");
    assert.deepEqual(after.assignment, { projectKind: "local", projectId });
    assert.deepEqual(after.roots, [root]);
    console.log(
        JSON.stringify({
            local: "native-project-draft",
            projectId,
            draftId,
            threadId,
            turnId,
            requests: modelSeen.map(requestIdentity),
            assignment: after.assignment,
            cwdMatches: true,
        }),
    );
} finally {
    app.close();
    model.close();
    model.closeAllConnections();
}
