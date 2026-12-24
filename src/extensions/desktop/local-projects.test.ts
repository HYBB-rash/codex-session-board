import assert from "node:assert/strict";
import { test } from "node:test";
import { projectIssue } from "../../i18n/wire/project.js";
import { createDesktopConnection, nativeRequestTimeoutMs } from "./connection.js";
import { hostId, localHostId, type ThreadId } from "./identity.js";
import { localMembershipReply, readLocalMemberships } from "./local-projects.js";
import { parseDesktopCommand } from "./main.js";

const thread = () => crypto.randomUUID() as ThreadId;
const id = thread();
const other = thread();
const remote = "remote-ssh-discovered:elsewhere";
const home = async () => "/home/user/.codex";
const local = { projectKind: "local", projectId: "legacy" };
const assigned = { kind: "project", projectId: "server" };
const owner = { accountId: "owner", userId: "user" };
const request = {
    kind: "local-project-memberships",
    ...owner,
    hostId: localHostId,
    threadIds: [id],
};

function services(
    assignments: unknown,
    projectlessThreadIds: string[] = [],
    owners: unknown = {},
    mapping: unknown = { legacy: "server" },
) {
    return {
        threadProjectAssignments: {
            readMemberships: async () => ({ assignments, projectlessThreadIds }),
        },
        applicationState: {
            async read(key: string) {
                if (key === "thread-project-membership-host-ids") return { value: owners };
                assert.equal(key, "app-server-project-id-by-legacy-project-id-by-host");
                return {
                    value: {
                        "local:/another/home": { legacy: "other" },
                        "local:/home/user/.codex": mapping,
                    },
                };
            },
        },
    };
}

test("native memberships use the active local home and return only requested IDs", async () => {
    const none = thread();
    const missing = thread();
    const registry = services({ [id]: local, [other]: local }, [none], { [id]: "local" });
    const ids = [id, none, missing];
    const result = await readLocalMemberships(registry, home, ids);
    assert.deepEqual(result, { [id]: assigned, [none]: { kind: "projectless" } });
    assert.deepEqual(localMembershipReply(result, ids)?.get(id), assigned);
    const unscoped = services({ [id]: local }, [], null, {});
    assert.deepEqual(await readLocalMemberships(unscoped, home, [id]), {
        [id]: { kind: "project", projectId: "legacy" },
    });
});

test("contradictory, foreign and malformed membership evidence stays unconfirmed", async () => {
    for (const registry of [
        services({ [id]: local }, [id]),
        services({ [id]: local }, [], { [id]: remote }),
        services({}, [], { [id]: remote }),
        services({ [id]: { ...local, hostId: remote } }),
        services({ [id]: { ...local, projectKind: "remote" } }),
        services({ [id]: { ...local, projectId: "g-p-work" } }),
        services({ [id]: null }),
        services({ [id]: local }, [], {}, { legacy: null }),
    ])
        assert.deepEqual(await readLocalMemberships(registry, home, [id]), {
            [id]: { kind: "unconfirmed" },
        });
    await assert.rejects(readLocalMemberships(services(null), home, [id]), {
        message: projectIssue.membership,
    });
    await assert.rejects(readLocalMemberships(services({ [id]: local }, [], []), home, [id]), {
        message: projectIssue.mapping,
    });
    assert.deepEqual(await readLocalMemberships(services({}), assert.fail, [id]), {});
    assert.equal(await readLocalMemberships({}, assert.fail, [id]), null);
});

test("the membership bridge rejects unscoped requests and unrelated replies", () => {
    assert.deepEqual(parseDesktopCommand(request), request);
    for (const change of [{ accountId: null }, { hostId: remote }, { threadIds: [id, 1] }])
        assert.throws(() => parseDesktopCommand({ ...request, ...change }));
    for (const invalid of [
        { [other]: assigned },
        { [id]: { kind: "project" } },
        { [id]: { ...assigned, projectId: "g-p-work" } },
        { [id]: null },
        [],
    ])
        assert.throws(() => localMembershipReply(invalid, [id]), {
            message: projectIssue.membershipReceipt,
        });
});

test("a replaced connection cannot deliver local project evidence", async () => {
    const ssh = hostId(remote);
    assert.ok(ssh);
    let calls = 0;
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId, ssh] }),
        send: () => assert.fail(),
        async sidebar(command) {
            calls++;
            assert.deepEqual(command, request);
            for (const state of ["disconnected", "connected"])
                desktop.receive({
                    type: "codex-app-server-connection-changed",
                    hostId: localHostId,
                    state,
                });
            return { [id]: assigned };
        },
    });
    desktop.knownHosts();
    await desktop.localProjectMemberships(desktop.capture(ssh), owner, [id]);
    await desktop.localProjectMemberships(desktop.capture(localHostId), owner, []);
    await assert.rejects(
        desktop.localProjectMemberships(desktop.capture(localHostId), owner, [id]),
        /连接已变更/,
    );
    assert.equal(calls, 1);
});

test("an unresponsive native registry cannot hold a catalog read open indefinitely", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        send: () => assert.fail(),
        sidebar: () => new Promise(() => {}),
    });
    desktop.knownHosts();
    const reading = desktop.localProjectMemberships(desktop.capture(localHostId), owner, [id]);
    t.mock.timers.tick(nativeRequestTimeoutMs);
    await assert.rejects(reading, /项目归属读取超时/);
});
