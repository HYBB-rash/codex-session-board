import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { mark, openDrawer, seedIdentity, until } from "./native-composer-cdp.mjs";
import {
    button,
    editorText,
    evaluate,
    first,
    focus,
    pressEnter,
    ready,
    type,
} from "./native-composer-ui.mjs";

const projectName = "ComposerProject";
const project = join(homedir(), "ChatGPT", projectName);
const board = `document.querySelector('[data-codex-enhancer-wide-board]')?.firstElementChild?.shadowRoot`;
const ui = (selector) => `${board}?.querySelector(${JSON.stringify(selector)})`;
const git = (path, ...args) =>
    execFileSync("git", ["-C", path, ...args], { encoding: "utf8" }).trim();

async function createGitProject() {
    assert.equal(homedir(), "/home/tester");
    await assert.rejects(lstat(project), { code: "ENOENT" });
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
    assert.equal(await realpath(project), project);
    await assert.rejects(lstat(join(project, ".git")), { code: "ENOENT" });
    git(project, "init", "--initial-branch=main");
    git(
        project,
        "-c",
        "user.name=Offline fixture",
        "-c",
        "user.email=offline@example.invalid",
        "commit",
        "--allow-empty",
        "-m",
        "fixture",
    );
    assert.equal(git(project, "rev-parse", "--show-toplevel"), project);
}

async function openProjectDraft() {
    await until(
        () => evaluate(`Boolean(document.querySelector('[data-codex-enhancer-product-mode]'))`),
        "board remounted after project creation",
    );
    await openDrawer(first, { growList: true });
    await until(() => evaluate(`${ui("#new-session")}?.disabled===false`), "enabled new Session");
    await evaluate(`${ui("#new-session")}.click()`);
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
    await until(
        () =>
            evaluate(
                `!!document.querySelector('[data-codex-enhancer-conversation-scrim]') && !document.querySelector('[data-codex-enhancer-conversation-loading]')`,
            ),
        "new native session",
    );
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

export async function prepareWorktree() {
    await seedIdentity(first);
    await createGitProject();
    await openProjectDraft();
    await selectNativeWorktree();

    assert.deepEqual(
        git(project, "worktree", "list", "--porcelain")
            .split("\n")
            .filter((line) => line.startsWith("worktree ")),
        [`worktree ${project}`],
    );
    return project;
}

export async function proveWorktree({ cwd, projectId }) {
    assert.notEqual(cwd, project);
    const trees = git(project, "worktree", "list", "--porcelain")
        .split("\n")
        .filter((line) => line.startsWith("worktree "));
    assert.deepEqual(trees, [`worktree ${project}`, `worktree ${cwd}`]);
    assert.equal(
        git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"),
        join(project, ".git"),
    );
    assert.equal(git(cwd, "rev-parse", "HEAD"), git(project, "rev-parse", "main"));
    assert.equal(git(project, "branch", "--show-current"), "main");
    assert.equal(git(project, "status", "--porcelain"), "");
    mark("ordinary-worktree", { trees, projectId });
}
