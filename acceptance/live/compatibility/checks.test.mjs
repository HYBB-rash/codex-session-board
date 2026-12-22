import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { failedWindow, validateWindow } from "../../../scripts/compatibility/checks.mjs";
import { begin, verifyEvidence } from "../../../scripts/compatibility/evidence.mjs";
import { sha256 } from "../../../scripts/compatibility/workspace.mjs";
import { requireTurnBinding } from "./native-turn.mjs";
import { receiptLog } from "./receipt-log.mjs";
import { cached } from "./rpc-fixture.mjs";

const choices = ["ChatGPT Work", "Codex", "Enhancer"];
function successfulTurn() {
    const before = { threadId: "thread", turnId: "turn", status: "inProgress" };
    const visits = [1, 2, 1, 0, 2, 0, 1, 2, 0, 2, 1, 0].map((index, i) => ({
        choice: choices[index],
        keyboard: [1, 2, 5, 6, 8, 9].includes(i),
        drawer: index === 2,
        refocused: index === 2,
        remounted: i === 1 || i === 4,
    }));
    return {
        visits,
        before,
        after: { ...before, status: "completed" },
        draft: true,
        searchShortcut: [true, false, true],
        shortcutOwnership: [
            [4, 5],
            [6, 7],
            [8, 9],
        ],
        starts: 1,
        interrupts: 0,
    };
}

function fixture(language = {}) {
    const nonce = randomUUID(),
        version = "26.1.2";
    const rpm = {
        name: `chatgpt-${version}-1.x86_64`,
        headerSha256: "a".repeat(64),
        payloadSha256: "b".repeat(64),
    };
    const { contract: rpc, samples } = cached();
    const factories = [
        { id: "atom", source: "selection", shape: { active: "object" } },
        { id: "command", source: "registry", shape: { available: 2, defaults: 1, register: 3 } },
        { id: "preference", source: "setting", shape: { option: "getter" } },
    ];
    const roles = Object.fromEntries(
        ["mode", "commands", "preference"].map((key, i) => {
            const { id, source, shape } = factories[i];
            return [key, { id, exports: Object.keys(shape).sort(), sha256: sha256(source) }];
        }),
    );
    const continuity = successfulTurn();
    const released = { tasks: 0, boards: 0, host: false, commands: false, owners: 0 };
    const result = {
        ...language,
        lifecycle: { initial: released, active: 1, final: { ...released } },
        nonce,
        version,
        factories,
        status: "pass",
        state: { rows: choices, mode: "work", commands: true },
        continuity,
    };
    function check(status = 0, allow = false, prefix = "", filter = (x) => x) {
        const stdout =
            prefix +
            filter(receiptLog(result, structuredClone(rpm), structuredClone(samples)))
                .map((x) => JSON.stringify(x))
                .join("\n");
        return validateWindow(
            { status, stdout },
            { nonce, version, rpm, roles, rpc, ...language },
            allow,
        );
    }
    return { result, check, spec: { nonce, version, rpm, roles, rpc, ...language } };
}

test("a failed original case or old-version regression after repair never qualifies", () => {
    const { check, result } = fixture();
    assert.equal(check().status, "pass");
    delete result.continuity;
    result.status = "mode-regression";
    result.lifecycle.active = 0;
    result.state = { rows: choices.slice(0, 2), mode: null, commands: false };
    assert.equal(check(3, true).status, "mode-regression");
    assert.throws(() => check(3, false));
    assert.throws(() => check(0, true));
    assert.throws(() => check(1, true));
});

for (const [name, mutate] of Object.entries({
    missingHeartbeat: (r) => {
        delete r.continuity.shortcutOwnership;
    },
    failedOwnership: (r) => {
        r.continuity.shortcutOwnership[1][1] = false;
    },
    repeatedOwnership: (r) => {
        r.continuity.shortcutOwnership[0][1] = 4;
    },
    lostRenewal: (r) => {
        r.continuity.shortcutOwnership[1] = [];
    },
    missingShortcut: (r) => {
        delete r.continuity.searchShortcut;
    },
    shortcutLeak: (r) => {
        r.continuity.searchShortcut[1] = true;
    },
    shortcutNotRestored: (r) => {
        r.continuity.searchShortcut[2] = false;
    },
    partialRelease: (r) => {
        delete r.lifecycle;
    },
    alreadyMounted: (r) => {
        r.lifecycle.initial.host = true;
    },
    duplicateCommands: (r) => {
        r.lifecycle.active = 2;
    },
    missingOwner: (r) => {
        r.lifecycle.active = 0;
    },
    staleListener: (r) => {
        r.lifecycle.final.owners = 1;
    },
    leakedSidebar: (r) => {
        r.lifecycle.final.tasks = 1;
    },
    leakedDrawer: (r) => {
        r.lifecycle.final.boards = 1;
    },
    stale: (r) => {
        r.nonce = randomUUID();
    },
    swapped: (r) => {
        r.version = "26.0.5";
    },
    fake: (r) => {
        r.factories[0].source = "unrelated";
    },
    exports: (r) => {
        r.factories[1].shape.register = 2;
    },
    draft: (r) => {
        r.continuity.draft = false;
    },
    focus: (r) => {
        r.continuity.visits[1].refocused = false;
    },
    drawer: (r) => {
        r.continuity.visits.pop();
    },
    remount: (r) => {
        r.continuity.visits[4].remounted = false;
    },
    turn: (r) => {
        r.continuity.after.turnId = "another";
    },
    interrupted: (r) => {
        r.continuity.interrupts = 1;
    },
    duplicate: (r) => {
        r.continuity.starts = 2;
    },
    registry: (r) => {
        r.state.commands = false;
    },
}))
    test(`exit 0 cannot hide an invalid window observation: ${name}`, () => {
        const { result, check } = fixture();
        mutate(result);
        assert.throws(() => check());
    });

for (const phase of [
    "verification-build",
    "candidate-gates",
    "isolated-install",
    "installed-reference",
]) {
    test(`failed subprocess leaves no candidate: ${phase}`, (t) => {
        const root = mkdtempSync(join(tmpdir(), "negative-stage-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const run = begin(root);
        assert.throws(() => run.command(phase, root, process.execPath, ["-e", "process.exit(1)"]));
        assert.throws(() => run.finish("pending"));
        assert.equal(run.finish("blocked", phase), 2);
        const record = verifyEvidence(run.dir);
        assert.equal(record.status, "blocked");
        assert.equal(record.steps[0].exitCode, 1);
        assert(!record.candidate && !record.releaseReady);
    });
}

test("an ownership loss cannot be misreported as a broken mode selector", (t) => {
    const root = mkdtempSync(join(tmpdir(), "identity-loss-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const run = begin(root);
    const event = JSON.stringify({
        phase: "ownership-lost",
        value: { reason: "connection", sequence: 3 },
    });
    assert.throws(
        () =>
            run.command("installed-reference", root, process.execPath, [
                "-e",
                "console.log(process.argv[1]);process.exit(1)",
                event,
            ]),
        /连接归属失效/,
    );
    const { result } = fixture();
    const stdout = [event, JSON.stringify({ phase: "result", value: result })].join("\n");
    assert.throws(() => validateWindow({ status: 0, stdout }, {}, false), /ownership lost/);
});

test("the first error survives a contradictory exit and later errors in the command receipt", (t) => {
    const root = mkdtempSync(join(tmpdir(), "failed-cleanup-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const run = begin(root);
    const events = [
        {
            phase: "failure",
            value: { order: 1, name: "interaction", message: "drawer deadline\nstack" },
        },
        { phase: "failure", value: { order: 2, name: "complete", message: "turn deadline" } },
        { phase: "cleanup", value: { name: "complete", success: false } },
    ];
    const prefix = `${events.map((event) => JSON.stringify(event)).join("\n")}\n`;
    assert.throws(() => fixture().check(0, false, prefix), /window failure/);
    assert.throws(
        () => fixture().check(0, false, `${JSON.stringify(events[2])}\n`),
        /window failure/,
    );
    assert.throws(
        () =>
            run.command("before-candidate", root, process.execPath, [
                "-e",
                "console.log(process.argv[1])",
                prefix,
            ]),
        /interaction.*drawer deadline.*logs\/before-candidate/,
    );
    assert.deepEqual(run.record.steps[0].windowErrors, events);
});

test("a passing summary cannot replace the process, bridge, trusted click and native turn receipts", () => {
    const { check } = fixture();
    for (const phase of [
        "runtime-rpm",
        "rpc-cache",
        "official-host",
        "cleanup",
        "intact",
        "turn",
        "turn-client",
        "native-turn",
        "shortcut",
        "shortcut-ownership",
        "before-drawer",
        "after-drawer",
        "native-receipts",
        "lifecycle",
    ])
        assert.throws(() => check(0, false, "", (lines) => lines.filter((x) => x.phase !== phase)));
    const breakProof = (phase, mutate) =>
        assert.throws(() =>
            check(0, false, "", (lines) => {
                mutate(lines.find((x) => x.phase === phase).value);
                return lines;
            }),
        );
    breakProof("after-drawer", (x) => {
        x.events[0].trusted = false;
    });
    breakProof("after-drawer", (x) => {
        x.events[0].at = 0;
    });
    breakProof("before-drawer", (x) => {
        x.bridge = false;
    });
    breakProof("after-drawer", (x) => {
        x.platform = "darwin";
    });
    breakProof("runtime-rpm", (x) => {
        x.headerSha256 = "c".repeat(64);
    });
    breakProof("official-host", (x) => {
        x.portFile = "bad";
    });
    breakProof("native-receipts", (x) => {
        x[0] = "method=turn/interrupt ";
    });
});

test("a title request cannot stand in for the held main turn during replay", () => {
    const { check } = fixture();
    const title = { phase: "held-request", value: { threadId: "title", turnId: "summary" } };
    const replay = (change) =>
        check(0, false, "", (events) => {
            const index = events.findIndex((x) => x.phase === "turn");
            events.splice(index, 0, title);
            return change(events);
        });
    replay((events) => events);
    const main = (row) => row.phase === "held-request" && row !== title;
    assert.throws(() => replay((events) => events.filter((row) => !main(row))));
    for (const action of ["duplicate", "late", "stale"]) {
        assert.throws(() =>
            replay((events) => {
                const index = events.findIndex(main);
                const entry = events[index];
                if (action === "duplicate") events.splice(index, 0, entry);
                if (action === "late") events.splice(-1, 0, ...events.splice(index, 1));
                if (action === "stale") entry.value.turnId = "another";
                return events;
            }),
        );
    }
});

test("a correct RPC response cannot cover a stale renderer, switched host or missing stop observer", () => {
    const { check } = fixture();
    for (const change of [
        { hostId: "remote-ssh:peer" },
        { threadId: "other" },
        { turnId: "other" },
        { status: "interrupted" },
        { watching: false },
        { stopped: true },
        { connected: "unavailable" },
        { client: "162671e2-ee5a-49e0-90b3-4930e5dcdbf6" },
    ])
        for (const index of [0, 4, 13])
            assert.throws(() =>
                check(0, false, "", (rows) => {
                    const events = rows.filter(({ phase }) => phase === "native-turn");
                    Object.assign(events[index].value, change);
                    return rows;
                }),
            );
});

test("distinguish an unavailable stop observer from a stale native turn in the first error", () => {
    const connection = { hostId: "local", client: "native" };
    const turn = { threadId: "session", turnId: "turn", status: "inProgress" };
    const active = { ...connection, ...turn, connected: "ready", watching: true, stopped: false };
    const check = (changes) => requireTurnBinding({ ...active, ...changes }, connection, turn);
    check({});
    assert.throws(() => check({ watching: false }), /停止观察器/);
    assert.throws(() => check({ turnId: "old" }), /读回不一致：turnId/);
    assert.throws(() => check({ client: "other", stopped: true }), /client、stopped/);
});

test("a missing menu despite live mode and commands is a distinct regression, never a passing window", () => {
    const { check, result } = fixture();
    delete result.continuity;
    result.status = "menu-regression";
    result.state.rows = choices.slice(0, 2);
    assert.equal(check(3, true).status, "menu-regression");
    assert.throws(() => check(3, false));
    assert.throws(() => check(0, true));
    result.state.commands = false;
    result.lifecycle.active = 0;
    assert.throws(() => check(3, true));
    result.status = "menu-commands-regression";
    assert.equal(check(3, true).status, result.status);
    assert.throws(() => check(0, true));
    assert.throws(() => check(3, false));
    result.state.rows = choices;
    assert.throws(() => check(3, true));
});

test("a retained scroll must leave the old native host, lose the view while inert and regain it on a new host", () => {
    function portal(events) {
        for (const { phase, value } of events) {
            if (phase === "sidebar-hidden") value.retained = value.parked = true;
            if (phase === "sidebar-restored") value.sameScroll = value.oldScrollConnected = true;
        }
        return events;
    }
    const { check } = fixture();
    const exercise = (filter) => check(0, false, "", filter);
    for (const layout of [portal, (rows) => rows]) {
        let sample;
        exercise((events) => {
            sample = layout(events);
            return sample;
        });
        for (const phase of ["sidebar-hidden", "sidebar-restored"]) {
            assert.throws(() => exercise(() => sample.filter((x) => x.phase !== phase)));
            const index = sample.findIndex((x) => x.phase === phase);
            for (const name of Object.keys(sample[index].value)) {
                const broken = structuredClone(sample);
                const { value } = broken[index];
                const actual = value[name];
                value[name] = typeof actual === "boolean" ? !actual : actual + 1;
                assert.throws(() => exercise(() => broken), name);
            }
        }
    }
    assert.throws(() =>
        exercise((events) => {
            const index = events.findIndex((x) => x.phase === "sidebar-hidden");
            [events[index], events[index + 1]] = [events[index + 1], events[index]];
            return events;
        }),
    );
});

test("total visits cannot hide an untested keyboard route into Codex", () => {
    const { result, check } = fixture();
    for (const visit of result.continuity.visits)
        if (visit.choice === "Codex") visit.keyboard = false;
    assert.throws(() => check());
});

test("a verified window opens in Enhancer while retaining the underlying native mode", () => {
    const { check } = fixture();
    check();
    for (const change of [
        { native: "codex" },
        { label: "Switch mode, current mode: ChatGPT Work" },
        { label: "Switch mode, current mode: Codex" },
    ])
        assert.throws(() =>
            check(0, false, "", (rows) => {
                Object.assign(rows.find((row) => row.phase === "mode-dismiss").value, change);
                return rows;
            }),
        );
});

test("a mode visit requires trusted menu input, dismissal and verified selection receipts", () => {
    const { check } = fixture();
    for (const phase of ["mode-dismiss", "mode-selection", "mode-reselect"])
        assert.throws(() => check(0, false, "", (lines) => lines.filter((x) => x.phase !== phase)));
    for (const change of [
        (proof) => {
            proof.focused = false;
        },
        (proof) => {
            proof.label = "Codex";
        },
        (proof) => {
            proof.native = "work";
        },
        (proof) => {
            proof.actions.at(-1).trusted = false;
        },
        (proof) => {
            proof.actions.at(-1).owned = false;
        },
        (proof) => {
            proof.actions.at(-1).target = "Enhancer";
        },
        (proof) => {
            proof.actions.splice(2, 1);
        },
        (proof) => {
            proof.actions[0].action = "pointerdown";
        },
    ])
        assert.throws(() =>
            check(0, false, "", (lines) => {
                change(lines.find((x) => x.phase === "mode-reselect").value);
                return lines;
            }),
        );
});

test("an English window must not satisfy a Chinese case", () => {
    const { result, check } = fixture();
    result.locale = "zh-CN";
    result.localeFixture = "offline-native-catalog";
    assert.throws(() => check());
});

test("language metadata alone cannot certify an English fallback or authorize product edits", () => {
    const language = { locale: "zh-CN", localeFixture: "offline-native-catalog" };
    const { result, check } = fixture(language);
    check();
    assert.throws(() => check(0, true), /language fixture/);
    fixture({ locale: "zh-CN" }).check();
    assert.throws(() => fixture({ ...language, locale: "en-US" }).check());
    assert.throws(() => fixture({ ...language, localeFixture: "unknown" }).check());
    for (const phase of ["language-fixture", "native-locale"])
        assert.throws(() =>
            check(0, false, "", (rows) => rows.filter((row) => row.phase !== phase)),
        );
    for (const change of [
        (events) => {
            events["language-fixture"].sameUser = false;
        },
        (events) => {
            events["language-fixture"].before = "Cached";
        },
        (events) => {
            events["native-locale"].title = "ChatGPT Work";
        },
        (events) => {
            events["mode-dismiss"].labels[0] = "ChatGPT Work";
        },
        (events) => {
            events["mode-selection"].label = "Switch mode, current mode: ChatGPT Work";
        },
    ])
        assert.throws(() =>
            check(0, false, "", (rows) => {
                change(Object.fromEntries(rows.map(({ phase, value }) => [phase, value])));
                return rows;
            }),
        );
    delete result.continuity;
    result.status = "menu-regression";
    result.state.rows = choices.slice(0, 2);
    assert.throws(() => check(3, true), /language fixture/);
});

test("drawer visits do not prove that the handle regained focus", () => {
    const { check } = fixture();
    assert.throws(() =>
        check(0, false, "", (lines) => lines.filter((x) => x.phase !== "closed-drawer")),
    );
});

test("trusted Enter on Enhancer cannot replace arrow navigation across the last row", () => {
    const { check } = fixture();
    assert.throws(() =>
        check(0, false, "", (lines) => {
            const row = lines.find(
                (x) =>
                    x.phase === "mode-selection" && x.value.actions.some((e) => e.action === "End"),
            );
            const end = row.value.actions.findIndex((e) => e.action === "End");
            row.value.actions.splice(end + 1, row.value.actions.length - end - 2);
            return lines;
        }),
    );
});

test("drawer handback requires a fresh trusted action followed by handle focus", () => {
    const { check } = fixture();
    for (const i of [0, 1, 2, 3]) {
        for (const mutate of [
            (x) => {
                x.focused = false;
            },
            (x) => {
                x.events[0].trusted = false;
            },
            (x) => {
                x.events[0].at = 0;
            },
            (x) => {
                x.events.push(x.events[0]);
            },
            (x) => {
                x.events.at(-1).id = "other";
            },
            (x) => {
                x.events.at(-1).trusted = false;
            },
            (x) => {
                x.events.reverse();
            },
            (x) => {
                Object.assign(
                    x.events[0],
                    i === 1
                        ? { type: "keydown", key: "Escape" }
                        : { type: "click", id: "board-collapse" },
                );
            },
        ])
            assert.throws(() =>
                check(0, false, "", (lines) => {
                    mutate(lines.filter((x) => x.phase === "closed-drawer")[i].value);
                    return lines;
                }),
            );
    }
});

test("a mutated menu receipt must not mutate the summary or following cases", () => {
    const { result, check } = fixture();
    const expected = structuredClone(result);
    assert.throws(() =>
        check(0, false, "", (lines) => {
            lines.find((x) => x.phase === "mode-dismiss").value.labels.push("Settings");
            return lines;
        }),
    );
    assert.deepEqual(result, expected);
    assert.deepEqual(check(), expected);
});

test("unrecognized menus cannot produce an automatic referral", () => {
    const { result, check } = fixture();
    delete result.continuity;
    result.status = "menu-regression";
    result.state.rows = choices.slice(0, 2);
    for (const change of [
        (proof) => {
            proof.labels.push("Settings");
        },
        (proof) => {
            proof.labels[1] = "Archive";
        },
        (proof) => {
            proof.label = "Settings: ChatGPT Work";
        },
    ])
        assert.throws(() =>
            check(3, true, "", (lines) => {
                for (const row of lines.filter((x) => x.phase === "mode-dismiss"))
                    change(row.value);
                return lines;
            }),
        );
});

test("reordered native items bind the chosen row, not its former position", () => {
    const { check } = fixture();
    function reorder(row) {
        const [work, codex, enhancer] = row.labels;
        row.labels = [codex, work, enhancer];
        if (row.actions[0].action !== "Enter") return;
        const enter = row.actions.pop();
        const keys = [
            ["Home", codex],
            ["ArrowDown", codex],
            ["ArrowUp", work],
        ];
        if (enter.target === work) keys.push(["ArrowDown", codex]);
        if (enter.target === enhancer)
            keys.push(["End", codex], ["ArrowDown", enhancer], ["ArrowUp", codex]);
        row.actions = [
            row.actions[0],
            ...keys.map(([action, target]) => ({ action, target, trusted: true, owned: true })),
            enter,
        ];
    }
    const result = check(0, false, "", (lines) => {
        for (const { phase, value } of lines) if (phase.startsWith("mode-")) reorder(value);
        return lines;
    });
    assert.equal(result.status, "pass");
});

test("a weakened validator cannot pass its controls just by accepting the unmodified window", async () => {
    const { negativeControls } = await import(
        "../../../scripts/compatibility/receipt-controls.mjs"
    );
    const { check } = fixture();
    let raw;
    check(0, false, "", (events) => {
        raw = events;
        return events;
    });
    const text = raw.map((row) => JSON.stringify(row)).join("\n");
    const guarding = (fn) =>
        negativeControls(text, true, (log) => {
            const changed = log.split("\n").map((line) => JSON.parse(line));
            if (fn?.(changed)) return;
            check(0, false, "", () => changed);
        });
    const rejected = guarding();
    for (const feature of [
        "keyboardCodex",
        "reselect",
        "shortcut",
        "draft",
        "interruption",
        "missingDetach",
        "staleMount",
    ])
        assert(rejected.includes(feature));
    for (const accept of [
        () => true,
        (rows) => rows.find((e) => e.phase === "result").value.continuity.draft === false,
    ]) {
        assert.throws(() => guarding(accept), { code: "ERR_ACCEPTANCE_SELF_CHECK" });
    }
});

test("retain independently verified failure details without converting a regression into a pass", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "failed-reference-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const { check, result, spec } = fixture();
    delete result.continuity;
    result.status = "menu-regression";
    result.state.rows = choices.slice(0, 2);
    const { save, privateDirectory } = await import("../../../scripts/compatibility/evidence.mjs");
    const { diagnosis } = await import("../../../scripts/compatibility/signals.mts");
    const step = { status: "failed", name: "after-reference", signal: null, exitCode: 3 };
    const log = join(privateDirectory(join(dir, "logs")), "after-reference.log");
    save(join(dir, "after-reference.case.json"), spec);
    check(3, true, "", (lines) => {
        save(log, lines.map((x) => JSON.stringify(x)).join("\n"));
        return lines;
    });
    const captured = failedWindow(dir, step);
    assert.equal(captured.status, "menu-regression");
    const report = {
        status: "blocked",
        steps: [step],
        failedWindow: captured,
        windows: { "before-reference": { version: spec.version, status: "pass" } },
    };
    assert.deepEqual(diagnosis(report).hypotheses, ["product-adapter"]);
    assert.equal(step.status, "failed");
    assert.throws(() => check(3, false));
    rmSync(log);
    report.failedWindow = failedWindow(dir, step);
    assert(report.failedWindow.unverified);
    assert.equal(diagnosis(report).certainty, "unresolved");
    assert.equal(failedWindow(dir, { ...step, name: "after-zh-reference" }), undefined);
});
