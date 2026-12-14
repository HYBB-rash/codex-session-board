import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostId, ThreadId } from "./desktop/connection.js";
import { type ProjectIdentityEvidence, projectRouteAliases } from "./project-identity.js";

const ssh = "remote-ssh:primary" as HostId;
const independent = "remote-ssh:independent" as HostId;
const control = "remote-control:fixture" as HostId;
const projectId = "project-id";
const threadId = "00000000-0000-4000-8000-000000000010" as ThreadId;
const secondThread = "00000000-0000-4000-8000-000000000011" as ThreadId;

function route(
    hostId: HostId,
    fields: Partial<ProjectIdentityEvidence> = {},
): ProjectIdentityEvidence {
    return {
        hostId,
        codexHome: "/home/fixture/.codex",
        projects: new Map([[projectId, {}]]),
        members: new Map([[threadId, projectId]]),
        ...fields,
    };
}

test("project and member evidence reuse the established SSH identity", () => {
    const sshRoute = route(ssh);
    const controlRoute = route(control, { codexHome: "/home/fixture/.codex/" });
    const aliases = projectRouteAliases([sshRoute, controlRoute], []);
    assert.deepEqual(aliases, [
        {
            control,
            ssh,
            projectId,
            threadId,
            codexHome: "/home/fixture/.codex",
        },
    ]);
    assert.deepEqual(projectRouteAliases([controlRoute], aliases), aliases);
    assert.deepEqual(projectRouteAliases([sshRoute], aliases), aliases);
});

test("same directory and project ID without a shared project member do not prove identity", () => {
    const otherMembers = new Map([[secondThread, projectId]]);
    assert.deepEqual(
        projectRouteAliases([route(ssh), route(control, { members: otherMembers })], []),
        [],
    );
});

test("different data directories prevent merging even when both project and thread IDs repeat", () => {
    const before = [route(ssh), route(control)];
    const aliases = projectRouteAliases(before, []);
    const changed = route(control, { codexHome: "/home/fixture/codex-copy" });
    assert.deepEqual(projectRouteAliases([route(ssh), changed], []), []);
    assert.deepEqual(projectRouteAliases([changed], aliases), []);
});

test("Windows route evidence cannot merge different drives or UNC shares", () => {
    const primary = route(ssh, { codexHome: "D:/user/.codex" });
    const peer = route(control, { codexHome: "D:\\user\\.codex\\" });
    const aliases = projectRouteAliases([primary, peer], []);
    assert.equal(aliases.length, 1);
    for (const codexHome of ["C:\\user\\.codex", "\\\\company\\user\\.codex", "D:relative"]) {
        const other = route(control, { codexHome });
        assert.deepEqual(projectRouteAliases([primary, other], []), []);
        assert.deepEqual(projectRouteAliases([other], aliases), []);
    }
});

test("contradictory common project memberships invalidate an alias", () => {
    const members = new Map([
        [threadId, projectId],
        [secondThread, projectId],
    ]);
    const sshRoute = route(ssh, { members });
    const aliases = projectRouteAliases([sshRoute, route(control, { members })], []);
    const changed = route(control, {
        members: new Map([
            [threadId, projectId],
            [secondThread, null],
        ]),
    });
    assert.deepEqual(projectRouteAliases([sshRoute, changed], aliases), []);
});

test("two matching SSH candidates require an already established identity", () => {
    const aliases = projectRouteAliases([route(ssh), route(control)], []);
    const routes = [route(independent), route(ssh), route(control)];
    assert.deepEqual(projectRouteAliases(routes, []), []);
    assert.deepEqual(projectRouteAliases(routes, aliases), aliases);
    assert.deepEqual(projectRouteAliases([route(independent), route(control)], aliases), []);
});
