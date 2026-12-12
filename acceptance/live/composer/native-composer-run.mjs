import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { mark, modelSeen, until } from "./native-composer-cdp.mjs";
import { observeWindowRequests } from "./native-composer-requests.mjs";
import {
    board,
    boardOpen,
    button,
    call,
    editor,
    editTodo,
    evaluate,
    focus,
    newTodo,
    pressEnter,
    ready,
    record,
    saveButton,
    scrim,
    todoStore,
    type,
    ui,
    visiblePlan,
} from "./native-composer-ui.mjs";
import {
    createGitProject,
    openProjectTodo,
    project,
    selectNativeWorktree,
} from "./native-composer-worktree.mjs";

const file = "todo-reference.txt";
const marker = `first-turn-${randomUUID()}`;
const article = (id) => ui(`[data-todo-id="${id}"]`);

async function insertReference() {
    await focus();
    await type("@todo-reference");
    await until(
        () => evaluate(`document.body.innerText.includes('${file}')`),
        "native file suggestion",
    );
    await pressEnter();
    await until(
        () => evaluate(`!!${editor}.querySelector('[at-mention-path="${file}"]')`),
        "native file mention",
    );
}

async function openProject(worktree) {
    await createGitProject();
    await writeFile(`${project}/${file}`, "Isolated reference");
    const git = (...args) => execFileSync("git", ["-C", project, ...args]);
    git("add", file);
    git(
        "-c",
        "user.name=Offline fixture",
        "-c",
        "user.email=offline@example.invalid",
        "commit",
        "-m",
        "reference",
    );
    await openProjectTodo();
    if (worktree) await selectNativeWorktree();
}

async function save(scenario, chooseModel) {
    if (scenario === "run-recovery") await newTodo();
    else await openProject(scenario === "run-worktree");
    await observeWindowRequests(scenario);
    await chooseModel();
    if (scenario === "run-worktree") {
        await button("Add files and more");
        await until(async () => {
            await button("Plan mode");
            return visiblePlan();
        }, "native plan mode");
    }
    if (scenario !== "run-recovery") await insertReference();
    await focus();
    await type(marker);
    await until(() => evaluate(`!${saveButton}.disabled`), "save enabled");
    await evaluate(`${saveButton}.click()`);
    await until(() => evaluate(`!${scrim}`), "save from native composer");
    await boardOpen();
    const id = await until(
        () => evaluate(`${ui("[data-todo-id]")}?.dataset.todoId`),
        "saved execution card",
    );
    const saved = await record(id, 1);
    assert.equal(saved.target.hostId, "local");
    assert.equal(saved.target.cwd, scenario === "run-recovery" ? homedir() : project);
    assert.equal(saved.input.settings.model, "gpt-6.1-sol");
    assert.equal(saved.input.settings.effort, "medium");
    assert.equal(saved.input.settings.mode, scenario === "run-worktree" ? "plan" : "default");
    if (scenario !== "run-recovery") await verifyReference(saved);
    assert.equal(modelSeen.length, 0);
    mark("before-run", {
        id,
        target: saved.target,
        settings: saved.input.settings,
        modelRequests: 0,
    });
    return saved;
}

async function verifyReference(saved) {
    const mention = saved.input.document.content[0].content.find((x) => x.type === "atMention");
    assert.equal(mention.attrs.fsPath, `${project}/${file}`);
    assert.ok(saved.target.projectId);
    await editTodo(saved.id);
    await ready();
    assert.equal(
        await evaluate(
            `${editor}.querySelector('[at-mention-path="${file}"]')?.getAttribute('at-mention-fs-path')`,
        ),
        mention.attrs.fsPath,
    );
    await pressEnter();
    await until(() => evaluate(`!${scrim}`), "save reopened reference");
    const next = await record(saved.id, 2);
    assert.deepEqual(next.input.document, saved.input.document);
    assert.deepEqual(next.input.settings, saved.input.settings);
    assert.equal(next.input.persisted, saved.input.persisted);
    mark("mention-roundtrip", mention.attrs);
}

async function chooseSpeed(id, label) {
    const picker = `${article(id)}?.querySelector('[data-action="todo-speed"]')`;
    await until(() => evaluate(`${picker}?.disabled===false`), "speed picker ready");
    await evaluate(`${picker}.click()`);
    const item = `[...${board}.querySelectorAll('[role="menuitemradio"]')].find(x=>x.checkVisibility() && x.textContent.includes('${label}'))`;
    await until(() => evaluate(`Boolean(${item})`), "requested native speed");
    await evaluate(`${item}.click()`);
    await until(
        () => evaluate(`${picker}.textContent.includes('${label}')`),
        "selected card speed",
    );
}

async function runCard(id) {
    const run = `${article(id)}?.querySelector('.todo-run')`;
    await until(() => evaluate(`${run}?.disabled===false`), "runnable TODO");
    await evaluate(`{const run=${run};run.click();run.click()}`);
}

async function journal(id) {
    const dir = await todoStore();
    const names = (await readdir(dir)).filter(
        (name) => name.startsWith(`${id}.`) && name.endsWith(".json"),
    );
    const rows = await Promise.all(
        names.map(async (name) => JSON.parse(await readFile(`${dir}/${name}`))),
    );
    return rows.sort((a, b) => a.sequence - b.sequence);
}

async function waitForPhase(id, kind) {
    return until(
        async () => {
            const rows = await journal(id);
            return rows.at(-1)?.phase.kind === kind && rows;
        },
        `journal reaches ${kind}`,
        24000,
    ).catch(async (error) => {
        mark("run-diagnostic", {
            latest: (await journal(id)).at(-1)?.phase,
            board: await evaluate(`${ui("#board")}.innerText`),
            trace: await evaluate("window.todoRequestTrace"),
        });
        throw error;
    });
}

async function retry(saved) {
    const rows = await waitForPhase(saved.id, "retry");
    const failure = rows.at(-1);
    assert.match(failure.phase.message, /fixture stopped/);
    assert.equal(failure.input.text, saved.input.text);
    assert.equal(modelSeen.length, 0);
    await until(
        () => evaluate(`${article(saved.id)}?.dataset.todoStatus==='retry'`),
        "retry on same card",
    );
    await editTodo(saved.id);
    await ready();
    await pressEnter();
    await until(() => evaluate(`!${scrim}`), "save after failure");
    const restored = await record(saved.id, failure.sequence + 1);
    assert.equal(restored.input.settings.serviceTier, "default");
    assert.deepEqual(restored.input.settings.permission, saved.input.settings.permission);
    assert.equal(restored.input.text, saved.input.text);
    mark("retry-restored", {
        card: saved.id,
        revision: restored.revision,
        settings: restored.input.settings,
    });
    await runCard(saved.id);
}

async function readHost(threadId) {
    return call(async (id) => {
        const read = (method, params) =>
            window.todoRead(method, { threadId: id, ...params }, { timeoutMs: 8000 });
        const { thread } = await read("thread/read", { includeTurns: false });
        const { data, nextCursor } = await read("thread/turns/list", {
            limit: 10,
            itemsView: "full",
            sortDirection: "desc",
            cursor: null,
        });
        return {
            threadId: thread.id,
            cwd: thread.cwd,
            projectId: thread.projectId,
            turns: data.map(({ id, status, items }) => ({
                id,
                status,
                users: items
                    .filter((x) => x.type === "userMessage")
                    .map((x) => ({ clientId: x.clientId, content: x.content })),
            })),
            nextCursor,
        };
    }, threadId);
}

async function verifyReadback(result, turn) {
    const { threadId, turnId, cwd, messageId } = result.phase;
    const host = await until(async () => {
        const observed = await readHost(threadId);
        return observed.turns[0]?.status === "completed" && observed;
    }, "completed real turn");
    mark("native-readback", host);
    assert.equal(host.threadId, threadId);
    assert.equal(host.cwd, cwd);
    assert.equal(host.projectId, result.target.projectId);
    assert.equal(host.nextCursor, null);
    assert.equal(host.turns.length, 1);
    assert.equal(host.turns[0].id, turnId);
    assert.equal(host.turns[0].users.length, 1);
    assert.equal(host.turns[0].users[0].clientId, messageId);
    assert.ok(JSON.stringify(host.turns[0].users[0].content).includes(marker));
    assert.equal(turn.params.clientUserMessageId, messageId);
    assert.equal(turn.turnId, turnId);
    const sent = modelSeen.filter((x) => JSON.stringify(x.input).includes(marker));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].model, "gpt-6.1-sol");
    assert.equal(sent[0].reasoning.effort, "medium");
}

async function verifyExecution(result, scenario) {
    const trace = await evaluate("window.todoRequestTrace");
    mark("native-execution", trace);
    assert.equal(trace.starts.length, 1);
    assert.equal(trace.turns.length, 1);
    const [start] = trace.starts;
    const [turn] = trace.turns;
    assert.equal(start.id, result.phase.threadId);
    assert.equal(start.cwd, result.phase.cwd);
    assert.equal(start.projectId, result.target.projectId);
    assert.equal(start.model, "gpt-6.1-sol");
    assert.equal(start.serviceTier, scenario === "run-worktree" ? "priority" : "default");
    assert.equal(turn.params.serviceTier, start.serviceTier);
    assert.deepEqual(start.approvalPolicy, result.input.settings.permission.approvalPolicy);
    assert.deepEqual(turn.params.approvalPolicy, start.approvalPolicy);
    if (scenario === "run-worktree") {
        assert.ok(result.phase.cwd.startsWith(`${result.phase.worktreeRoot}/`));
        assert.equal(result.phase.worktreeCheckout.gitDirectory, `${project}/.git`);
        assert.equal(turn.params.collaborationMode.mode, "plan");
        assert.equal(turn.params.collaborationMode.settings.reasoning_effort, "medium");
    } else {
        assert.equal(start.cwd, result.target.cwd);
        assert.equal(turn.params.effort, "medium");
    }
    await verifyReadback(result, turn);
}

export async function runSavedTodo(scenario, chooseModel) {
    const saved = await save(scenario, chooseModel);
    await chooseSpeed(saved.id, scenario === "run-worktree" ? "快速" : "标准");
    await runCard(saved.id);
    if (scenario === "run-recovery") await retry(saved);
    const rows = await waitForPhase(saved.id, "complete");
    const phases = rows.map((x) => x.phase.kind);
    assert.ok(rows.every((x) => !x.phase.deleted));
    if (scenario === "run-recovery") {
        assert.ok(phases.includes("checking"));
        assert.equal(await evaluate("window.todoRequestTrace.dropped"), true);
    }
    await verifyExecution(rows.at(-1), scenario);
    await until(() => evaluate(`!${article(saved.id)}`), "completed handoff retires the TODO card");
    mark("run-verified", { id: saved.id, phases, turns: 1, matchedUserMessages: 1 });
}
