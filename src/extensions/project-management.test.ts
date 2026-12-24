import assert from "node:assert/strict";
import { test } from "node:test";
import { getLocale, setLocale } from "../i18n/core.js";
import {
    createProjectManagement,
    desiredNativeProject,
    type ProjectHost,
} from "./project-management.js";
import type {
    ManagedProject,
    NativeProjectValue,
    ProjectIntent,
    ProjectJournal,
    ProjectValue,
} from "./project-management-types.js";

const ssh = "remote-ssh-discovered:fixture";
const control = "remote-control:fixture";
const original = { id: "remote-id", name: "Existing", roots: ["/fixture/original"] };
const nativeOriginal = { ...original, id: "native-id", hostId: ssh };

function fixture(hostId = ssh) {
    let journal: ProjectJournal = { revision: 0, bindings: [], intents: [] };
    const targets = new Map<string, ProjectValue>();
    const native = new Map<string, NativeProjectValue>();
    const writes: string[] = [];
    const created = new Map<string, ProjectValue>();
    const fault = {
        target: false,
        consent: false,
        incomplete: false,
        deferLocalRemoval: false,
        unsupportedWrites: false,
    };
    const local = hostId === "local";

    function host(): ProjectHost {
        return {
            id: hostId,
            label: local ? "本机" : "fixture",
            connected: true,
            complete: !fault.incomplete,
            local,
            writable: hostId !== control,
            acceptsNativeHost: (id) => id === hostId,
            key: (id) => `key:${id}`,
            projects: [...targets.values()],
        };
    }

    function writeNative(intent: ProjectIntent) {
        writes.push(`native:${intent.action}`);
        if (fault.consent) return null;
        const desired = desiredNativeProject(intent);
        const id = intent.nativeBefore?.id ?? `native:${intent.id}`;
        if (desired) native.set(id, { ...desired, id, hostId });
        else native.delete(id);
        if (local) {
            const localId = intent.targetBefore?.id ?? id;
            if (desired) targets.set(localId, { ...desired, id: localId });
            else if (!fault.deferLocalRemoval) targets.delete(localId);
        }
        return native.get(id) ?? null;
    }

    function writeTarget(intent: ProjectIntent) {
        writes.push(`target:${intent.action}`);
        const desired = intent.after;
        const id = intent.targetBefore?.id ?? `project:${intent.id}`;
        const previous = created.get(intent.id);
        if (intent.action === "create" && previous) return previous;
        if (!desired) {
            targets.delete(id);
            return null;
        }
        const result = { id, ...desired };
        targets.set(id, result);
        if (intent.action === "create") created.set(intent.id, result);
        if (fault.target) throw new Error("回执丢失");
        return result;
    }

    const ports: Parameters<typeof createProjectManagement>[0] = {
        enabled: () => true,
        scope: async () => "fixture-account",
        hosts: () => [host()],
        load: async () => structuredClone(journal),
        async store(_account, next) {
            assert.equal(journal.revision + 1, next.revision);
            journal = structuredClone(next);
        },
        target: {
            supportsWrite: async () => !fault.unsupportedWrites,
            async validateDirectory() {},
            list: async () => [...targets.values()],
            read: async (_host, id) => targets.get(id) ?? null,
            write: async (_host, intent) => writeTarget(intent),
        },
        native: {
            catalog: async () => ({
                entries: [...native.values()],
                capabilities: new Map([
                    [hostId, { canCreate: true, canEdit: true, canRemove: true }],
                ]),
            }),
            write: async (intent) => writeNative(intent),
        },
        usage: async () => ({ active: 3, archived: 1 }),
        changed() {},
    };
    return { ports, native, targets, writes, fault, journal: () => journal };
}

async function onlyItem(
    projects: ReturnType<typeof createProjectManagement>,
): Promise<ManagedProject> {
    const { items } = await projects.readCatalog();
    assert.equal(items.length, 1);
    const [item] = items;
    assert.ok(item);
    return item;
}

async function linkExisting(data: ReturnType<typeof fixture>) {
    data.targets.set(original.id, original);
    data.native.set(nativeOriginal.id, nativeOriginal);
    const projects = createProjectManagement(data.ports);
    const row = await onlyItem(projects);
    assert.ok(row.actions.includes("link"));
    const linked = await projects.submit({
        action: "link",
        operationId: "link-existing",
        projectId: row.id,
        revision: row.revision,
    });
    assert.equal(linked.state, "applied");
    return projects;
}

test("local project mutations use the native service and clean up only after target readback", async () => {
    const data = fixture("local");
    const projects = createProjectManagement(data.ports);
    assert.equal(
        (
            await projects.submit({
                action: "create",
                operationId: "create-local",
                hostId: "local",
                name: "Local",
                path: "/fixture/local",
            })
        ).state,
        "applied",
    );
    const existing = await onlyItem(projects);
    assert.equal(
        (
            await projects.submit({
                action: "rename",
                operationId: "rename-local",
                projectId: existing.id,
                revision: existing.revision,
                name: "Renamed",
            })
        ).state,
        "applied",
    );
    const renamed = await onlyItem(projects);
    assert.equal(
        (
            await projects.submit({
                action: "changeDirectory",
                operationId: "move-local",
                projectId: renamed.id,
                revision: renamed.revision,
                path: "/fixture/other",
            })
        ).state,
        "applied",
    );
    const selected = await onlyItem(projects);
    const preview = await projects.removalPreview(selected.id, selected.revision);
    assert.deepEqual([preview.active, preview.archived], [3, 1]);
    assert.equal(
        (
            await projects.submit({
                action: "remove",
                operationId: "remove-local",
                projectId: selected.id,
                revision: selected.revision,
                token: preview.token,
            })
        ).state,
        "applied",
    );
    assert.deepEqual((await projects.readCatalog()).items, []);
    assert.deepEqual(data.writes, [
        "native:create",
        "native:rename",
        "native:changeDirectory",
        "native:remove",
    ]);
});

test("SSH creation resumes after a lost target receipt without another native registration", async () => {
    const data = fixture();
    const projects = createProjectManagement(data.ports);
    data.fault.target = true;
    const input = {
        action: "create",
        operationId: "create-ssh",
        hostId: ssh,
        name: "New",
        path: "/fixture/new",
    } as const;
    assert.equal((await projects.submit(input)).state, "pending");
    assert.equal((await projects.submit(input)).state, "pending");
    const restarted = createProjectManagement(data.ports);
    assert.equal(
        (await restarted.submit({ action: "continue", operationId: input.operationId })).state,
        "applied",
    );
    assert.equal((await onlyItem(restarted)).native, "linked");
    assert.equal(data.targets.size, 1);
    assert.equal(data.native.size, 1);
    assert.deepEqual(data.writes, ["native:create", "target:create", "target:create"]);
});

test("a verified Remote Control alias confirms a lost SSH rename receipt without writing", async () => {
    const data = fixture();
    const projects = await linkExisting(data);
    const row = await onlyItem(projects);
    data.fault.target = true;
    const result = await projects.submit({
        action: "rename",
        operationId: "rename-ssh",
        projectId: row.id,
        revision: row.revision,
        name: "Renamed before reconnect",
    });
    assert.equal(result.state, "pending");
    const originalHosts = data.ports.hosts;
    data.ports.hosts = () =>
        originalHosts().map((host) => ({ ...host, id: control, writable: false }));
    await projects.observe();
    assert.equal(data.journal().intents.at(-1)?.done?.state, "applied");
    assert.deepEqual(data.writes, ["native:rename", "target:rename"]);
});

test("SSH with a read-only project protocol keeps discovery and association available", async () => {
    const data = fixture();
    data.fault.unsupportedWrites = true;
    const projects = await linkExisting(data);
    const catalog = await projects.readCatalog();
    assert.equal(catalog.hosts[0]?.canCreate, false);
    assert.deepEqual(catalog.items[0]?.actions, []);
    await assert.rejects(
        projects.submit({
            action: "create",
            operationId: "unsupported-project",
            hostId: ssh,
            name: "Unavailable",
            path: "/fixture/unavailable",
        }),
        { name: "ProjectConflict" },
    );
    assert.deepEqual(data.writes, []);
});

test("linking and refreshing mirror a remote rename and a confirmed deletion", async () => {
    const data = fixture();
    const projects = await linkExisting(data);
    assert.deepEqual(data.writes, []);
    data.targets.set(original.id, { ...original, name: "Renamed at source" });
    await projects.observe();
    assert.equal(data.native.get(nativeOriginal.id)?.name, "Renamed at source");
    data.targets.clear();
    data.fault.incomplete = true;
    await projects.observe();
    assert.equal(data.native.size, 1);
    data.fault.incomplete = false;
    await projects.observe();
    assert.equal(data.native.size, 0);
    assert.deepEqual(data.writes, ["native:mirror", "native:mirror"]);
});

test("a new remote root waits for consent, and cancellation keeps the target intact", async () => {
    const data = fixture();
    const projects = await linkExisting(data);
    data.targets.set(original.id, { ...original, roots: ["/fixture/relocated"] });
    await projects.observe();
    const pending = await onlyItem(projects);
    assert.ok(pending.operationId);
    assert.deepEqual(pending.actions, ["continue"]);
    assert.deepEqual(data.writes, []);
    data.fault.consent = true;
    assert.equal(
        (await projects.submit({ action: "continue", operationId: pending.operationId })).state,
        "pending",
    );
    assert.deepEqual(data.targets.get(original.id)?.roots, ["/fixture/relocated"]);
    data.fault.consent = false;
    assert.equal(
        (await projects.submit({ action: "continue", operationId: pending.operationId })).state,
        "applied",
    );
    assert.deepEqual(data.native.get(nativeOriginal.id)?.roots, ["/fixture/relocated"]);
});

test("a removal token only authorizes the project that was previewed", async () => {
    const data = fixture("local");
    for (const id of ["first", "second"]) {
        const project = { id, name: id, roots: [`/fixture/${id}`] };
        data.targets.set(id, project);
        data.native.set(id, { ...project, hostId: "local" });
    }
    const projects = createProjectManagement(data.ports);
    const { items } = await projects.readCatalog();
    const first = items.find(({ name }) => name === "first");
    const second = items.find(({ name }) => name === "second");
    assert.ok(first && second);
    const { token } = await projects.removalPreview(first.id, first.revision);
    await projects.removalPreview(second.id, second.revision);
    const remove = (project: ManagedProject) =>
        projects.submit({
            action: "remove",
            operationId: `remove-${project.name}`,
            projectId: project.id,
            revision: project.revision,
            token,
        });
    await assert.rejects(remove(second), { name: "ProjectConflict" });
    assert.deepEqual(data.writes, []);
    assert.equal((await remove(first)).state, "applied");
    assert.deepEqual(data.writes, ["native:remove"]);
    assert.deepEqual([...data.targets.keys()], ["second"]);
    assert.deepEqual([...data.native.keys()], ["second"]);
});

test("a changed target blocks deletion after the preview", async () => {
    const data = fixture();
    const projects = await linkExisting(data);
    const item = await onlyItem(projects);
    const removal = await projects.removalPreview(item.id, item.revision);
    data.targets.set(original.id, { ...original, name: "Changed concurrently" });
    await assert.rejects(
        projects.submit({
            action: "remove",
            operationId: "stale-delete",
            projectId: item.id,
            revision: item.revision,
            token: removal.token,
        }),
        { name: "ProjectConflict" },
    );
    assert.deepEqual(data.writes, []);
    assert.equal(data.native.size, 1);
});

test("project candidates retain exact paths and the historical description across languages", async (t) => {
    const previous = getLocale();
    t.after(() => setLocale(previous));
    const data = fixture("local");
    const roots = ["/fixture/name、with、separator", "/fixture/user {folder}"];
    const project = { ...original, roots };
    data.targets.set(project.id, project);
    for (const id of ["first", "second"]) data.native.set(id, { ...project, id, hostId: "local" });
    const projects = createProjectManagement(data.ports);
    const before = data.journal();
    setLocale("zh-CN");
    const item = await onlyItem(projects);
    assert.equal(item.native, "ambiguous");
    assert.equal(item.candidates?.length, 2);
    for (const candidate of item.candidates ?? []) {
        assert.deepEqual(candidate.roots, roots);
        assert.equal(candidate.path, roots.join("、"));
    }
    setLocale("en-US");
    assert.deepEqual(await onlyItem(projects), item);
    assert.deepEqual(data.writes, []);
    assert.deepEqual(data.journal(), before);
});

test("ambiguous native entries require an explicit selection before linking", async () => {
    const data = fixture();
    data.targets.set(original.id, original);
    data.native.set(nativeOriginal.id, nativeOriginal);
    data.native.set("other", { ...nativeOriginal, id: "other" });
    const projects = createProjectManagement(data.ports);
    const item = await onlyItem(projects);
    assert.equal(item.native, "ambiguous");
    const input = {
        action: "link",
        operationId: "ambiguous",
        projectId: item.id,
        revision: item.revision,
    } as const;
    await assert.rejects(projects.submit(input), { name: "ProjectConflict" });
    const linked = await projects.submit({ ...input, nativeId: "other" });
    assert.equal(linked.state, "applied");
    assert.equal(data.journal().bindings[0]?.native.id, "other");
    assert.deepEqual(data.writes, []);
});

test("a Remote Control only host can link without invoking target writes", async () => {
    const data = fixture(control);
    data.targets.set(original.id, original);
    const projects = createProjectManagement(data.ports);
    const item = await onlyItem(projects);
    assert.deepEqual(item.actions, ["link"]);
    assert.equal(
        (
            await projects.submit({
                action: "link",
                operationId: "link-control",
                projectId: item.id,
                revision: item.revision,
            })
        ).state,
        "applied",
    );
    assert.deepEqual(data.writes, ["native:link"]);
    assert.deepEqual((await onlyItem(projects)).actions, []);
});

test("a native local removal stays pending through the undo window and observes expiry without resending", async () => {
    const data = fixture("local");
    const projects = createProjectManagement(data.ports);
    data.targets.set(original.id, original);
    data.native.set(nativeOriginal.id, { ...nativeOriginal, hostId: "local" });
    data.fault.deferLocalRemoval = true;
    const item = await onlyItem(projects);
    const preview = await projects.removalPreview(item.id, item.revision);
    const result = await projects.submit({
        action: "remove",
        operationId: "remove-with-undo",
        projectId: item.id,
        revision: item.revision,
        token: preview.token,
    });
    assert.equal(result.state, "pending");
    await projects.observe();
    assert.equal((await onlyItem(projects)).native, "pending");
    data.targets.clear();
    await createProjectManagement(data.ports).observe();
    assert.deepEqual((await projects.readCatalog()).items, []);
    assert.deepEqual(data.writes, ["native:remove"]);
});
