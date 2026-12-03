import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostId, ThreadId } from "../../../extensions/desktop/identity.js";
import { projectKey } from "../../../extensions/project-identity.js";
import type { BoardSession } from "../../session.js";
import {
    confirmedSidebarProject,
    currentSidebarSession,
    projectScope,
    sessionsInSidebarScope,
    sidebarProjectOptions,
} from "./project-scope.js";

const accountScope = "account";
const threadId = "a0000000-0000-4000-8000-000000000001" as ThreadId;
const local = "local" as HostId;
const ssh = "remote-ssh-discovered:macbook" as HostId;

function session(id: string, hostId: HostId, extra: Partial<BoardSession> = {}): BoardSession {
    return {
        id,
        accountScope,
        hostId,
        threadId,
        title: id,
        state: null,
        updatedAt: 1,
        note: "",
        version: 1,
        inputVersion: 1,
        sectionVersion: "section",
        presence: "present",
        catalogCurrent: true,
        projectId: projectKey(hostId, "same-project"),
        ...extra,
    };
}

test("follow uses the current account, host and session even before the project catalogue arrives", () => {
    const localChat = session("local", local);
    const remoteChat = session("ssh", ssh);
    const snapshot = { accountScope, sessions: [localChat, remoteChat] };
    const current = currentSidebarSession(snapshot, { accountScope, hostId: ssh, threadId });
    assert.equal(current, remoteChat);
    assert.equal(confirmedSidebarProject(current), remoteChat.projectId);
    assert.deepEqual(sessionsInSidebarScope(snapshot.sessions, "follow", current), [remoteChat]);
    assert.equal(
        currentSidebarSession(snapshot, { accountScope: "other", hostId: ssh, threadId }),
        undefined,
    );
    assert.equal(
        currentSidebarSession(
            { ...snapshot, sessions: [{ ...remoteChat, accountScope: "other" }] },
            { accountScope, hostId: ssh, threadId },
        ),
        undefined,
    );
});

test("pending membership shows all and cached projects remain usable in a fixed scope", () => {
    const unassigned = session("confirmed empty", local, { projectId: null });
    const pending = session("missing membership", ssh);
    delete pending.projectId;
    const oldNull = session("unconfirmed empty", ssh, { projectId: null, projectIssue: "pending" });
    const cached = session("cached project", ssh, {
        presence: "cachedUnknown",
        catalogCurrent: false,
    });
    const cachedNull = { ...cached, id: "cached empty", projectId: null };
    const active = [unassigned, pending, oldNull, cached, cachedNull];
    assert.deepEqual(sessionsInSidebarScope(active, "follow", pending), active);
    assert.deepEqual(sessionsInSidebarScope(active, "follow", cached), active);
    assert.deepEqual(sessionsInSidebarScope(active, "follow", unassigned), [unassigned]);
    assert.deepEqual(sessionsInSidebarScope(active, "unassigned"), [unassigned]);
    assert.deepEqual(
        sessionsInSidebarScope(active, projectScope(projectKey(ssh, "same-project"))),
        [cached],
    );
});

test("same-name projects show their host and directory with distinct option values", () => {
    const options = sidebarProjectOptions([
        { id: "id", hostId: local, hostLabel: "本机", label: "同名项目", paths: ["/local"] },
        { id: "ssh-id", hostId: ssh, hostLabel: "macbook", label: "同名项目", paths: ["/remote"] },
    ]);
    assert.deepEqual(
        options.map(({ value, label }) => [value, label]),
        [
            ["project:id", "同名项目 · 本机 · /local"],
            ["project:ssh-id", "同名项目 · macbook · /remote"],
        ],
    );
});
