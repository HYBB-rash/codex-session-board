import assert from "node:assert/strict";
import { test } from "node:test";
import { getLocale, setLocale } from "../../i18n/core.js";
import { localProjectFacts, projectChoices } from "../../ui/browse/project-choices.js";
import {
    confirmedSidebarProject,
    currentSidebarSession,
    projectScope,
    sessionsInSidebarScope,
} from "../../ui/browse/sidebar-scope.js";
import type { BoardSession } from "../../ui/session.js";
import { cloudProjectKey } from "../cloud-directory.js";
import { projectKey } from "../project-identity.js";
import type { HostId, ThreadId } from "./identity.js";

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

test("following a cached Work session keeps the current highlight while project membership is pending", () => {
    const projectId = cloudProjectKey("g-p-saved");
    const work = session("Work", local, {
        cloudSource: "work",
        projectId,
        presence: "cachedUnknown",
        catalogCurrent: false,
        threadId: "a0000000-0000-4000-8000-000000000002" as ThreadId,
    });
    const confirmed = session("Unassigned Codex", local, { projectId: null });
    const current = { cloud: true, accountScope, threadId: work.threadId as ThreadId } as const;
    for (const pending of [work, { ...work, projectId: null }]) {
        const sessions = [pending, confirmed];
        const displayed = currentSidebarSession({ accountScope, sessions }, current);
        assert.equal(displayed, pending);
        assert.equal(confirmedSidebarProject(displayed), undefined);
        assert.deepEqual(sessionsInSidebarScope(sessions, "follow", displayed), sessions);
        assert.deepEqual(sessionsInSidebarScope(sessions, "unassigned"), [confirmed]);
        assert.deepEqual(
            sessionsInSidebarScope(sessions, projectScope(projectId)),
            pending.projectId ? [pending] : [],
        );
        const { presence: _presence, catalogCurrent: _catalog, ...live } = pending;
        const updated = [live, confirmed];
        const selected = currentSidebarSession({ accountScope, sessions: updated }, current);
        assert.equal(selected, live);
        assert.equal(confirmedSidebarProject(selected), pending.projectId);
        assert.deepEqual(
            sessionsInSidebarScope(updated, "follow", selected),
            pending.projectId ? [live] : updated,
        );
    }
});

test("same-name projects retain their host, directory and stable selection ID", (context) => {
    const locale = getLocale();
    context.after(() => setLocale(locale));
    const projects = [
        { id: "id", hostId: local, hostLabel: "本机", label: "同名项目", paths: ["/local"] },
        {
            id: "ssh-id",
            hostId: ssh,
            hostLabel: "macbook",
            remote: true,
            label: "同名项目 · macbook",
            paths: ["/remote"],
        },
    ];
    const options = projectChoices(
        projects.map((item) => localProjectFacts(item)),
        ({ id }) => projectScope(id),
    );
    const search = options.map(({ keywords }) => keywords);
    for (const [next, device] of [
        ["zh-CN", "本机"],
        ["en-US", "This device"],
    ] as const) {
        setLocale(next);
        assert.deepEqual(
            options.map(({ id, name, description, group }) => [id, name, description, group?.id]),
            [
                ["project:id", "同名项目", "/local", local],
                ["project:ssh-id", "同名项目", "/remote", ssh],
            ],
        );
        assert.deepEqual(
            options.map(({ group }) => group?.name),
            [device, "macbook"],
        );
        assert.deepEqual(
            options.map(({ keywords }) => keywords),
            search,
        );
        assert.ok(search[0]?.includes(device));
    }
});
