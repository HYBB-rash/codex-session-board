import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import {
    failModelResponse,
    mark,
    scriptModelResponse,
    seedIdentity,
    seedWindowPlatform,
    until,
} from "./native-composer-cdp.mjs";

function toolCall(name, index, args) {
    const id = `fixture-${name}-${index}`;
    return {
        id,
        type: "function_call",
        name,
        call_id: id,
        arguments: JSON.stringify(args),
        status: "completed",
    };
}

function setWait(mode, index) {
    return mode === "approval"
        ? toolCall("exec_command", index, {
              cmd: `echo isolated-approval-${index}`,
          })
        : toolCall("request_user_input", index, {
              questions: [
                  {
                      id: `check-${index}`,
                      header: "Lifecycle",
                      question: `Isolated input ${index}`,
                      options: [
                          { label: "Continue (Recommended)", description: "Continue the fixture" },
                          { label: "Skip", description: "Skip the fixture" },
                      ],
                  },
              ],
          });
}

async function findButton(client, label) {
    const expression = `[...document.querySelectorAll('button,[role=button]')].find(x => x.checkVisibility() && !x.disabled && ${label}.test((x.getAttribute('aria-label') ?? '') + ' ' + (x.textContent ?? '').trim()))`;
    return until(
        () => client.evaluate(`Boolean(${expression})`),
        `native control ${label}`,
        12000,
    ).then(() => client.evaluate(`${expression}.click()`));
}

async function respond(client, mode) {
    if (mode === "approval")
        return findButton(client, /approve once|allow once|yes, proceed|approve\b|allow\b/i);
    await findButton(client, /Continue \(Recommended\)/i);
    await findButton(client, /submit|continue|send answer/i);
}

const { windowRpc } = createRequire(import.meta.url)("./dist/runtime/window-rpc.js");

async function localRequest(client, method, params) {
    const hosts = await client.call(windowRpc);
    const local = hosts.find(({ hostId }) => hostId === "local");
    assert.ok(local?.client);
    return client.call(windowRpc, { ...local, method, params, timeoutMs: 8000 });
}

async function latestNativeTurn(client, threadId) {
    const result = await localRequest(client, "thread/turns/list", {
        threadId,
        limit: 1,
        sortDirection: "desc",
        itemsView: "notLoaded",
    });
    return result.data[0];
}

function archiveRequest(request, card) {
    return request("/api/archive", {
        id: card.id,
        updatedAt: card.updatedAt,
        version: card.version,
        inputVersion: card.inputVersion,
        sectionVersion: card.sectionVersion,
        turnId: card.archiveTurnId,
        inputKey: card.archiveInputKey,
        attemptId: crypto.randomUUID(),
    });
}

async function verifyResumeTarget(client, card, expected) {
    assert.equal(card.automaticState, expected);
    const available = await until(
        () =>
            client.call((id) => {
                const root = document.querySelector("[data-codex-enhancer-tasks]")?.shadowRoot;
                const source = root?.querySelector(
                    `[data-task-state="deferred"] [data-task-id="${id}"]`,
                );
                if (!source?.draggable) return;
                const dataTransfer = new DataTransfer();
                const send = (element, type) =>
                    element.dispatchEvent(
                        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
                    );
                if (!send(source, "dragstart")) return;
                try {
                    return [...root.querySelectorAll("[data-task-state]")]
                        .filter((group) => !send(group, "dragover"))
                        .map((group) => group.dataset.taskState);
                } finally {
                    send(source, "dragend");
                }
            }, card.id),
        "deferred session is draggable in the sidebar",
    );
    assert.deepEqual(available, [expected]);
    mark("native-resume-target", { id: card.id, available, synthetic: true });
}

async function confirmManagementLoop(client, request, before, turnId) {
    const { id, accountScope } = before;
    assert.match(id, /^[a-f0-9-]{36}$/);
    assert.match(accountScope, /^[a-f0-9]{64}$/);
    const revisions = [];
    const journal = async (card, decision) => {
        const { session, schemaVersion } = JSON.parse(
            await readFile(
                `state/codex-home/enhancer-tasks-v2-${accountScope}/${id}.${card.version}.json`,
                "utf8",
            ),
        );
        assert.equal(schemaVersion, 2);
        assert.equal(session.execution?.observedOn?.thread, id);
        assert.equal(session.execution.turnId, turnId);
        assert.equal(session.execution.termination, "completed");
        assert.equal(session.decision, decision);
        assert.equal(session.version, card.version);
        assert.equal(session.inputVersion, before.inputVersion);
        assert.equal(session.note, card.note);
        revisions.push([card.version, card.state]);
    };
    const native = async (archived) => {
        const { data } = await localRequest(client, "thread/list", {
            archived,
            includedThreadIds: [id],
            limit: 2,
            useStateDbOnly: true,
        });
        return data.find((row) => row.id === id);
    };
    const original = await native(false);
    assert.ok(original);
    assert.ok(Object.hasOwn(original, "section"));
    assert.equal(before.state, "review");
    assert.ok(before.canDefer && before.canArchive);
    assert.equal(before.archiveTurnId, turnId);
    assert.equal(before.automaticState, "review");
    const change = async ({ version, inputVersion, sectionVersion }, intent) => {
        const { session } = await request("/api/state", {
            id,
            version,
            inputVersion,
            sectionVersion,
            intent,
            note: "isolated loop",
        });
        assert.equal(session.version, version + 1);
        assert.equal(session.note, "isolated loop");
        const row = await native(false);
        assert.ok(row);
        assert.deepEqual(row.section, original.section);
        return session;
    };
    const held = await change(before, "defer");
    assert.equal(held.state, "deferred");
    await journal(held, "defer");
    await verifyResumeTarget(client, held, "review");
    const resumed = await change(held, "resume-automatic");
    assert.equal(resumed.state, "review");
    assert.ok(resumed.canArchive && !resumed.manual);
    await journal(resumed);
    const archived = await archiveRequest(request, resumed);
    assert.equal(archived.item.status, "archived", archived.item.message);
    assert.ok(await native(true));
    assert.equal(await native(false), undefined);
    const history = await request("/api/archive-read", { id });
    assert.ok(history.turns.some((turn) => turn.id === turnId));
    assert.deepEqual(await request("/api/archive-restore", { id }), { restored: true });
    const restored = await until(async () => {
        const { sessions } = await request("/api/refresh", {});
        return sessions.find((row) => row.id === id && !row.archived && row.canArchive);
    }, "restored ordinary session");
    assert.equal(restored.state, "review");
    assert.equal(restored.note, resumed.note);
    assert.equal(restored.version, resumed.version);
    assert.equal((await latestNativeTurn(client, id)).id, turnId);
    const current = await native(false);
    assert.ok(current);
    assert.deepEqual(current.section, original.section);
    assert.equal(await native(true), undefined);
    await journal(restored);
    mark("native-closed-loop", {
        id,
        turnId,
        revisions,
        archiveRead: true,
        restored: true,
        sectionPreserved: true,
    });
}

export async function verifyNativeWaiting(client, mode, start) {
    const id = await start(`Isolated ${mode} setup`);
    await until(
        () => client.evaluate(`document.body.innerText.includes('isolated echo')`),
        "native setup reply",
    );
    if (mode === "input") {
        await client.button("Add files and more");
        await client.button("Plan mode");
        await until(
            () =>
                client.evaluate(
                    `Boolean([...document.querySelectorAll('button[aria-label="Plan"]')].find(x=>x.checkVisibility()))`,
                ),
            "native Plan mode",
        );
    }
    const prompt = `Isolated desktop lifecycle ${mode}`;
    const gates = Array.from({ length: 3 }, () => Promise.withResolvers());
    scriptModelResponse(
        prompt,
        gates.map(({ promise }, index) => async (request) => {
            mark("native-lifecycle-model-request", {
                mode,
                index,
                fields: Object.keys(request),
                tools: request.tools?.flatMap(
                    ({ name, tools }) => name ?? tools?.map(({ name }) => name) ?? [],
                ),
            });
            await promise;
            return index < 2
                ? setWait(mode, index + 1)
                : {
                      id: "lifecycle-completed",
                      type: "message",
                      role: "assistant",
                      content: [{ type: "output_text", text: "isolated lifecycle finished" }],
                  };
        }),
    );
    if (mode === "input") assert.equal(await start(prompt), id);
    await seedIdentity(client);
    const { connectBoard } = createRequire(import.meta.url)("./dist/compat/client.js");
    const { request } = await connectBoard("state/session-board");
    const sequence = [];
    let expectedVersion = 0;
    const read = async (state, reason) => {
        const card = await until(
            async () => {
                const { sessions } = await request("/api/refresh", {});
                return sessions.find(
                    (row) =>
                        row.id === id &&
                        row.state === state &&
                        !row.readOnly &&
                        row.archiveTurnId &&
                        (!reason || reason.test(row.codexStatus ?? "")),
                );
            },
            `${mode} native ${state}`,
            12000,
        );
        const turn = await latestNativeTurn(client, id);
        assert(turn?.id);
        assert.equal(card.archiveTurnId, turn.id);
        assert.equal(card.automaticState, state);
        if (state === "in_progress") assert.equal(card.canDefer, false);
        sequence.push({ state, version: card.version, turnId: turn.id, reason: card.codexStatus });
        mark("native-lifecycle-phase", { mode, id, ...sequence.at(-1) });
        return card;
    };
    try {
        if (mode === "approval") {
            const reviewed = await read("review");
            const { version, inputVersion, sectionVersion } = reviewed;
            const deferred = await request("/api/state", {
                id,
                version,
                inputVersion,
                sectionVersion,
                intent: "defer",
            });
            assert.equal(deferred.session.state, "deferred");
            assert.equal(deferred.session.version, version + 1);
            expectedVersion = deferred.session.version + 1;
            mark("native-lifecycle-deferral", {
                id,
                previous: version,
                saved: deferred.session.version,
            });
            sequence.length = 0;
            const { turn } = await localRequest(client, "turn/start", {
                threadId: id,
                input: [{ type: "text", text: prompt, textElements: [] }],
                approvalPolicy: "on-request",
            });
            assert.ok(turn.id);
        }
        await read("in_progress");
        for (const { resolve } of gates.slice(0, 2)) {
            resolve();
            const card = await read("blocked", mode === "approval" ? /批准/ : /输入|交互/);
            assert.equal(card.canDefer, false);
            assert.equal(card.canArchive, true);
            const attempt = await archiveRequest(request, card);
            assert.equal(attempt.item.status, "rejected", attempt.item.message);
            assert.match(attempt.item.message, /需要确认/);
            assert.equal((await latestNativeTurn(client, id)).status, "inProgress");
            await respond(client, mode);
            await read("in_progress");
        }
        await client.send("Page.reload");
        await until(
            () =>
                client.evaluate(
                    `!window.restoreAcceptanceAccount && Boolean(document.querySelector('[data-app-shell-workspace]'))`,
                ),
            "native app shell reloaded without the previous account binding",
        );
        if (process.env.APP_PID) await seedWindowPlatform(client);
        gates[2].resolve();
        const terminal = await until(async () => {
            const turn = await latestNativeTurn(client, id);
            return turn?.status === "completed" && turn;
        }, "the App Server completed before the board account was rebound");
        assert.equal(terminal.id, sequence.at(-1).turnId);
        await seedIdentity(client);
        const finalized = await read("review");
        const { sessions } = await request("/api/refresh", {});
        assert.equal(sessions.find((row) => row.id === id)?.version, finalized.version);
        mark("native-lifecycle-reload", {
            mode,
            id,
            turnId: terminal.id,
            version: finalized.version,
            state: finalized.state,
        });
        assert.deepEqual(
            sequence.map(({ state }) => state),
            ["in_progress", "blocked", "in_progress", "blocked", "in_progress", "review"],
        );
        assert(
            sequence.every((entry) => entry.version === expectedVersion),
            "waiting, resuming or finishing must not journal each phase",
        );
        assert.equal(new Set(sequence.map(({ turnId }) => turnId)).size, 1);
        mark("native-lifecycle-waits", { mode, id, sequence });
        await confirmManagementLoop(client, request, finalized, terminal.id);
    } finally {
        for (const { resolve } of gates) resolve();
    }
}

export async function verifyNativeFailure(client, start) {
    const prompt = "Isolated native provider failure";
    failModelResponse(prompt);
    const id = await start(prompt);
    await seedIdentity(client);
    const { connectBoard } = createRequire(import.meta.url)("./dist/compat/client.js");
    const { request } = await connectBoard("state/session-board");
    const failed = await until(async () => {
        const { sessions } = await request("/api/refresh", {});
        return sessions.find(
            (row) => row.id === id && row.state === "blocked" && /失败/.test(row.codexStatus ?? ""),
        );
    }, "native provider failure reaches Blocked");
    assert.equal(failed.canDefer, true);
    assert.equal(failed.canArchive, true);
    const deferred = await request("/api/state", {
        id: failed.id,
        version: failed.version,
        inputVersion: failed.inputVersion,
        sectionVersion: failed.sectionVersion,
        intent: "defer",
    });
    const held = deferred.session;
    assert.equal(held.state, "deferred");
    await verifyResumeTarget(client, held, "blocked");
    const { session: resumed } = await request("/api/state", {
        id,
        version: held.version,
        inputVersion: held.inputVersion,
        sectionVersion: held.sectionVersion,
        intent: "resume-automatic",
    });
    assert.equal(resumed.state, "blocked");
    assert.equal(resumed.version, held.version + 1);
    assert.equal(resumed.note, held.note);
    const current = (await request("/api/refresh", {})).sessions.find((row) => row.id === id);
    assert.equal(current?.state, "blocked");
    assert.equal(current?.archiveTurnId, failed.archiveTurnId);
    assert(current?.canArchive);
    const archived = await archiveRequest(request, current);
    assert.equal(archived.item.status, "archived", archived.item.message);
    mark("native-lifecycle-failure", {
        id,
        state: failed.state,
        version: failed.version,
        reason: failed.reason,
        deferred: held.state,
        resumed: resumed.state,
        archived: archived.item.status,
    });
}
