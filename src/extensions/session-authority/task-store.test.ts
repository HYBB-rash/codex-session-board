import assert from "node:assert/strict";
import test from "node:test";
import { runtimePhase } from "../activity.js";
import { createDesktopConnection, localHostId } from "../desktop/connection.js";
import { createTaskStore, journalFileName, localEditOperation } from "./task-store.js";

function journal(directory: string, files: Map<string, string>) {
    const desktop = createDesktopConnection({
        bootstrap: () => ({ catalogHostIds: [localHostId] }),
        sidebar: async () => assert.fail("unexpected sidebar call"),
        send: async () => assert.fail("unexpected host call"),
    });
    desktop.taskFiles.list = async () =>
        [...files.keys()].map((fileName) => ({ fileName, isFile: true }));
    desktop.taskFiles.read = async (_, path) => {
        const data = files.get(path.slice(directory.length + 1));
        assert(data);
        return data;
    };
    return createTaskStore(desktop);
}

test("a cancellation receipt checks its committed choice independently of later deferrals", async () => {
    const target = {
        connection: { hostId: localHostId, epoch: crypto.randomUUID() },
        scope: "a".repeat(64),
        id: crypto.randomUUID(),
        directory: "/fixture",
        watchId: crypto.randomUUID(),
    };
    const id = crypto.randomUUID();
    const operation = await localEditOperation(target, {
        id,
        inputVersion: 0,
        version: 1,
        sectionVersion: "confirmed",
        intent: "resume-automatic",
    });
    const execution = runtimePhase(
        { type: "idle" },
        { id: "turn", status: "completed", items: [] },
    );
    assert(execution);
    const saved = {
        version: 2,
        inputVersion: 0,
        note: "kept",
        execution,
        phaseKey: execution.key,
        manual: false,
    };
    const deferred = { ...saved, decision: "defer", manual: true };
    const revision = (session: object) =>
        JSON.stringify({ schemaVersion: 2, session, operation: operation.id, confirmedAt: 1 });
    const file = journalFileName(id, 2);
    const files = new Map([
        ["identity", target.id],
        [file, revision(saved)],
        [journalFileName(id, 3), revision({ ...deferred, version: 3 })],
    ]);
    const store = journal(target.directory, files);
    const replay = () => store.readOperation(target, operation);
    const receipt = await replay();
    assert.equal(receipt?.committed.manual, false);
    assert.equal(receipt?.latest.decision, "defer");
    files.set(file, revision(deferred));
    await assert.rejects(replay(), { name: "TaskConflict" });
    files.set(file, revision({ ...saved, execution: undefined }));
    await assert.rejects(replay(), { name: "TaskConflict" });
});
