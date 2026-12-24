import assert from "node:assert/strict";
import { test } from "node:test";
import { boardAttention, confirmedBoardProject, dailyProject } from "../../ui/browse/attention.js";
import { cloudProjectFilter } from "../../ui/browse/cloud-projects.js";
import type { BoardSnapshot } from "../../ui/controller.js";
import type { BoardSession } from "../../ui/session.js";
import { cloudProjectKey } from "../cloud-directory.js";
import { legacySectionNames } from "../placement.js";
import { projectKey } from "../project-identity.js";
import { encodeCardId, encodeCloudCardId } from "./identity.js";

const accountScope = "current";
const remote = "remote-ssh:office";
const threadId = "a0000000-0000-4000-8000-000000000001";

function session(id: string, fields: Partial<BoardSession> = {}): BoardSession {
    return {
        id,
        title: "同名会话",
        accountScope,
        accessId: "visit",
        note: "",
        updatedAt: 1,
        state: "review",
        version: 1,
        inputVersion: 1,
        sectionVersion: "section",
        ...fields,
    };
}

function codex(id: string, fields: Partial<BoardSession> = {}) {
    return session(id, {
        source: "codex",
        presence: "present",
        catalogCurrent: true,
        projectId: null,
        ...fields,
    });
}

function work(id: string, fields: Partial<BoardSession> = {}) {
    return session(id, { source: "cloud", cloudSource: "work", projectId: null, ...fields });
}

function snapshot(...sessions: BoardSession[]): BoardSnapshot {
    return {
        accountScope,
        states: legacySectionNames,
        health: {},
        projectCatalog: { loaded: false, items: [] },
        sessions,
    };
}

test("daily sessions require an explicit current empty membership across hosts and Work", () => {
    const local = codex("local", { state: null });
    const ssh = codex("ssh", { remote: true, hostId: remote, readOnly: true });
    const submitted = work("first", { canOpen: false, readOnly: true, cloudExecution: "review" });
    for (const confirmed of [local, ssh, submitted])
        assert.equal(confirmedBoardProject(confirmed), dailyProject);
    const pending = [
        session("unknown", { projectId: null }),
        codex("stale", { catalogCurrent: false }),
        codex("issue", { projectIssue: "待确认" }),
        codex("identity", { canOpen: false }),
        codex("empty", { projectId: "" }),
        work("cached", { presence: "cachedUnknown", canOpen: false }),
        work("source", { cloudSource: "unknown" }),
        work("pending", { projectIssue: "待确认" }),
    ];
    for (const card of pending) assert.equal(confirmedBoardProject(card), undefined, card.id);
    const { counts, daily } = boardAttention(snapshot(local, ssh, submitted, ...pending));
    assert.deepEqual([...daily], ["local", "ssh", "first"]);
    assert.deepEqual(counts.get(dailyProject), { review: 2, blocked: 0 });
});

test("attention uses canonical host and Work identities and counts each active card once", () => {
    const local = codex(encodeCardId("local", threadId), { threadId, projectId: "same" });
    const ssh = codex(encodeCardId(remote, threadId), {
        threadId,
        hostId: remote,
        projectId: projectKey(remote, "same"),
        state: "blocked",
    });
    const cloud = work(encodeCloudCardId(accountScope, threadId), {
        threadId,
        projectId: cloudProjectKey("g-p-same"),
    });
    const { counts, outside } = boardAttention(
        snapshot(local, { ...local }, cloud, ssh, work("daily", { state: "blocked" })),
    );
    assert.deepEqual(counts.get("all"), { review: 2, blocked: 2 });
    assert.deepEqual(counts.get("project:same"), { review: 1, blocked: 0 });
    assert.deepEqual(counts.get(`project:${ssh.projectId}`), { review: 0, blocked: 1 });
    assert.deepEqual(counts.get(cloudProjectFilter("g-p-same")), { review: 1, blocked: 0 });
    assert.deepEqual(outside("all"), { review: 0, blocked: 0 });
    assert.deepEqual(outside("project:same"), { review: 1, blocked: 2 });
    assert.deepEqual(outside(dailyProject), { review: 2, blocked: 1 });
});

test("only accessible active review and blocked placements can raise attention", () => {
    const data = snapshot(
        codex("other", { accountScope: "other" }),
        codex("cached", { presence: "cachedUnknown", archivePending: true }),
        codex("revoked", { canOpen: false }),
        codex("unplaced", { state: null }),
        codex("archived", { archived: true }),
        codex("running", { state: "in_progress" }),
        work("later", { state: "deferred", cloudExecution: "blocked" }),
        work("unknown", { cloudSource: "unknown" }),
        work("review"),
    );
    assert.deepEqual(boardAttention(data).counts.get("all"), { review: 1, blocked: 0 });
    assert.equal(boardAttention({ ...data, offline: true }).counts.size, 0);
    assert.equal(boardAttention({ ...data, cloudEnabled: false }).counts.size, 0);
    assert.equal(boardAttention({ ...data, states: { blocked: "已阻塞" } }).counts.size, 0);
});

test("uncertain membership never implies a different project and conflicting states stay silent", () => {
    const data = snapshot(
        codex("pending", { projectIssue: "待确认" }),
        codex("conflict", { projectId: "alpha" }),
        codex("conflict", { projectId: "beta" }),
        work("ambiguous", { projectId: null }),
        work("ambiguous", { projectId: cloudProjectKey("g-p-test") }),
        work("contradiction"),
        work("contradiction", { state: "blocked" }),
    );
    for (const sessions of [data.sessions, data.sessions.toReversed()]) {
        const { counts, outside, daily } = boardAttention({ ...data, sessions });
        assert.ok(!daily.has("ambiguous"));
        assert.deepEqual([...counts], [["all", { review: 3, blocked: 0 }]]);
        assert.deepEqual(outside("project:alpha"), { review: 0, blocked: 0 });
        assert.deepEqual(outside(dailyProject), { review: 0, blocked: 0 });
    }
});
