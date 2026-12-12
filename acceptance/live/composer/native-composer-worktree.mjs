import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { mark, modelSeen, until } from "./native-composer-cdp.mjs";
import {
    board,
    boardOpen,
    button,
    editorText,
    editTodo,
    evaluate,
    focus,
    pressEnter,
    ready,
    record,
    saveButton,
    scrim,
    type,
    ui,
} from "./native-composer-ui.mjs";

const projectName = "ComposerProject";
const project = join(homedir(), "ChatGPT", projectName);
const text = "real native worktree setting round trip";

async function createGitProject() {
    await button("Add new project");
    await until(
        () => evaluate(`document.body.innerText.includes('Choose the type of project to create')`),
        "native project setup",
    );
    await button("Local");
    await button("Next");
    const name = `document.querySelector('input[aria-label="Project name"]')`;
    await until(() => evaluate(`Boolean(${name})`), "native local project form");
    await evaluate(`${name}.focus()`);
    await type(projectName);
    await button("Create project");
    const trust = () => evaluate(`document.body.innerText.includes('Trust this folder?')`);
    await until(trust, "native trust confirmation for the isolated project");
    await button("Trust folder");
    await until(async () => !(await trust()), "native project created");
    const git = (...args) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8" });
    git("init", "--initial-branch=main");
    git(
        "-c",
        "user.name=Offline fixture",
        "-c",
        "user.email=offline@example.invalid",
        "commit",
        "--allow-empty",
        "-m",
        "fixture",
    );
    assert.equal(git("rev-parse", "--show-toplevel").trim(), project);
}

async function openProjectTodo() {
    await until(
        () =>
            evaluate(
                `Boolean(document.querySelector('[data-codex-enhancer-item="session-board"]'))`,
            ),
        "board remounted after project creation",
    );
    await boardOpen();
    await until(() => evaluate(`${ui("#new-todo")}?.disabled===false`), "enabled project TODO");
    await evaluate(`${ui("#new-todo")}.click()`);
    await until(
        () => evaluate(`${ui("#new-project")}?.checkVisibility()`),
        "visible project picker",
    );
    await evaluate(`${ui("#new-project")}.click()`);
    const option = `[...${board}.querySelectorAll('[role="option"]')].find(x=>x.checkVisibility() && x.textContent.includes(${JSON.stringify(projectName)}))`;
    await until(() => evaluate(`Boolean(${option})`), "board sees the native Git project");
    await evaluate(`${option}.click()`);
    await until(
        () =>
            evaluate(`${ui("#new-project")}.textContent.includes(${JSON.stringify(projectName)})`),
        "chosen project",
    );
    await evaluate(`${ui("#new-target-open")}.click()`);
    await ready();
}

async function selectNativeWorktree() {
    await focus();
    await type("/worktree");
    await until(
        () => evaluate(`document.body.innerText.includes('Turn worktree mode on')`),
        "native worktree slash-command suggestion",
    );
    await pressEnter();
    await until(async () => (await editorText()) === "", "native worktree command consumed");
}

async function roundTripWorktree() {
    await createGitProject();
    await openProjectTodo();
    await selectNativeWorktree();
    await focus();
    await type(text);
    await until(() => evaluate(`!${saveButton}.disabled`), "native worktree TODO can save");
    await evaluate(`${saveButton}.click()`);
    await until(() => evaluate(`!${scrim}`), "initial worktree TODO published");
    await boardOpen();
    const card = await until(
        () => evaluate(`${board}?.querySelector('[data-todo-id]')?.getAttribute('data-todo-id')`),
        "worktree TODO card",
    );
    const initial = await record(card, 1);
    assert.equal(initial.input.cwd, project);
    assert.deepEqual(initial.input.settings.worktree, {
        startingState: { type: "branch", branchName: "main" },
        environmentConfigPath: null,
    });
    mark("native-worktree-saved", initial.input.settings.worktree);
    await editTodo(card);
    await ready();
    assert.equal(await editorText(), text);
    await focus();
    await type(" second revision");
    await pressEnter();
    await until(() => evaluate(`!${scrim}`), "reopened worktree TODO published");
    const next = await record(card, 2);
    assert.ok(next.input.text.includes("second revision"));
    assert.deepEqual(next.input.settings.worktree, initial.input.settings.worktree);
    assert.equal(modelSeen.length, 0);
    mark("native-worktree-reopened-and-saved", next.input.settings.worktree);
}

export { createGitProject, openProjectTodo, project, roundTripWorktree, selectNativeWorktree };
