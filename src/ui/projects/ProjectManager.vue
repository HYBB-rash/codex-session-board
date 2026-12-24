<template>
<dialog
    id="project-manager"
    ref="dialog"
    aria-labelledby="project-manager-title"
    @cancel="cancel"
    @close="clear"
    :aria-busy="busy"
    :closedby="busy ? 'none' : editor ? 'closerequest' : 'any'">
    <section class="project-manager-content" :aria-busy="busy || loading">
        <header class="project-manager-header wrap-row">
            <h2 id="project-manager-title">{{ title }}</h2>
            <button type="button" class="quiet" :disabled="busy || !!editor" @click="close">{{ common("close") }}</button>
        </header>
        <form v-if="editor" class="project-manager-form" @submit.prevent="submit">
            <p class="project-host">{{ editedHost && hostName(editedHost) }}</p>
            <template v-if="editedProject">
                <strong>{{ editedProject.name }}</strong>
                <ul class="project-paths muted-caption">
                    <li v-for="root in editedProject.roots" :key="root">{{ root }}</li>
                </ul>
            </template>
            <label v-for="field in inputFields" :key="field">
                {{ field === "name" ? managerText("name") : directoryLabel }}
                <input
                    v-model.trim="editor.submission[field]"
                    :maxlength="field === 'name' ? 255 : 4096"
                    :spellcheck="field === 'path' ? 'false' : undefined"
                    required
                    :disabled="busy"
                    data-project-focus>
            </label>
            <p v-if="action === 'changeDirectory'" class="reason">
                {{ managerText("existing") }}
                <template v-if="editedProject && editedProject.roots.length > 1">
                    {{ managerText("primary") }}
                </template>
            </p>
            <template v-if="action === 'remove' && editor.preview">
                <ul class="project-removal-impact">
                    <li>{{ membership("active", editor.preview.active) }}</li>
                    <li>{{ membership("archived", editor.preview.archived) }}</li>
                </ul>
                <p class="reason">{{ managerText("impact") }}</p>
            </template>
            <template v-if="action === 'link'">
                <template v-if="nativeOptions.length">
                    <label for="project-native-entry">{{ managerText("native") }}</label>
                    <Selection id="project-native-entry" :label="managerText('native')" :placeholder="managerText('select')"
                               :options="nativeOptions" :selected="editor.submission.nativeId || null" :search="projectSearch()"
                               :required="true" :disabled="busy" data-project-focus @choose="editor.submission.nativeId = $event" />
                </template>
                <p class="reason">{{ managerText("linkedRemote") }}</p>
            </template>
            <p v-if="action === 'continue'" class="reason">
                {{ managerText("resume") }}
            </p>
            <div class="dialog-actions">
                <button type="button" :disabled="busy" data-project-cancel @click="showList('discard')">{{ common("cancel") }}</button>
                <button
                    type="submit"
                    :class="action === 'remove' ? 'primary project-remove' : 'primary'"
                    :disabled="busy">
                    {{ submitLabel }}
                </button>
            </div>
        </form>
        <template v-else>
            <div class="project-manager-bar wrap-row">
                <label for="project-manager-host">{{ common("host") }}</label>
                <Selection id="project-manager-host" :label="common('host')" :options="hostOptions" :selected="selected"
                           :disabled="busy || !catalog.hosts.length" @choose="selectHost" />
                <button
                    type="button"
                    class="primary"
                    :disabled="busy || Boolean(readError) || !host?.canCreate"
                    @click="create">
                    {{ managerText("add") }}
                </button>
            </div>
            <p v-if="host?.reason" class="reason">{{ displayDiagnostic(host.reason) }}</p>
            <p v-if="!catalog.enabled && !loading && !readError" class="reason">
                {{ managerText("unverified") }}
            </p>
            <p v-if="loading && !catalog.hosts.length" role="status">{{ managerText("loading") }}</p>
            <p v-else-if="!readError && !items.length" class="reason" data-empty-projects>{{ managerText("empty") }}</p>
            <ul v-else class="project-manager-list">
                <li v-for="item in items" :key="item.id" class="project-manager-row" :data-native="item.native">
                    <div class="project-manager-info">
                        <strong>{{ item.name }}</strong>
                        <ul class="project-paths muted-caption">
                            <li v-for="root in item.roots" :key="root">{{ root }}</li>
                        </ul>
                        <p v-if="projectStatus(item)" class="project-status">{{ projectStatus(item) }}</p>
                    </div>
                    <ProjectActions
                        :project="item"
                        :disabled="busy || Boolean(readError)"
                        @select="(action, target) => choose(action, item, target)" />
                </li>
            </ul>
        </template>
        <p v-if="readError" class="notice" role="alert">{{ readText(readError) }}</p>
        <p v-if="notice.text" :class="notice.error ? 'notice' : 'reason'" role="status">{{ readText(notice.text) }}</p>
        <button v-if="readError" type="button" :disabled="loading || busy" @click="refresh">
            {{ managerText("refresh") }}
        </button>
    </section>
</dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowReactive, shallowRef, useTemplateRef } from "vue";
import type {
    ManagedProject,
    ManagedProjects,
    ProjectOperationResult,
    ProjectRemovalPreview,
    ProjectSubmission,
} from "../../extensions/project-management-types";
import { common } from "../../i18n/common";
import { type LiveText, readText } from "../../i18n/core";
import { diagnosticText, displayDiagnostic, localizedError } from "../../i18n/diagnostics.js";
import { managerText, operationText } from "../../i18n/manager";
import { scopeText } from "../../i18n/scope";
import { nativeProjectFacts, projectChoices, projectSearch } from "../browse/project-choices";
import type { BoardRequest } from "../controller";
import { Selection } from "../shared/selection";
import { type ExistingProjectAction, ProjectActions } from "./actions";
import {
    confirmedProjectChange,
    type OptimisticProject,
    optimisticProject,
    type ProjectProjection,
    projectRows,
} from "./optimistic";

const { ports } = defineProps<{
    ports: {
        request: BoardRequest;
        selectedHost(): string;
        locked(): boolean;
        refreshed(): Promise<void>;
        showProjection(projection?: ProjectProjection): void;
    };
}>();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const empty: ManagedProjects = { enabled: false, hosts: [], items: [] };
const catalog = shallowRef(empty);
const selected = ref("");
interface ProjectEditor {
    submission: ProjectSubmission;
    project?: ManagedProject | undefined;
    preview?: ProjectRemovalPreview | undefined;
    trigger?: HTMLButtonElement | null | undefined;
    attempted?: ProjectSubmission | undefined;
}
const editor = shallowRef<ProjectEditor>();
const reading = shallowRef<symbol>();
const loading = computed(() => reading.value !== undefined);
const busy = ref(false);
const notice = shallowRef<{ text: LiveText; error: boolean }>({ text: "", error: false });
const readError = shallowRef<LiveText>("");
const optimistic = shallowRef<OptimisticProject>();
const proposals = new Map<string, OptimisticProject>();
let interval: number | undefined;
let disposed = false;

const host = computed(() => catalog.value.hosts.find(({ id }) => id === selected.value));
const items = computed(() => projectRows(catalog.value.items, optimistic.value)
    .filter(({ hostId }) => hostId === selected.value));
const current = (request = reading.value) =>
    dialog.value?.open === true && !disposed && request === reading.value;
const action = computed(() => editor.value?.submission.action);
const inputFields = computed(() => {
    if (action.value === "create") return ["name", "path"] as const;
    if (action.value === "rename") return ["name"] as const;
    return action.value === "changeDirectory" ? ["path"] as const : [];
});
const directoryLabel = computed(() => action.value === "create" ? managerText("existingPath") : managerText("newPath"));
const editedProject = computed(() => editor.value?.project);
const editedHost = computed(() => {
    const id = editor.value?.submission.hostId ?? editedProject.value?.hostId;
    return catalog.value.hosts.find((item) => item.id === id);
});
const hostName = (entry: ManagedProjects["hosts"][number]) =>
    entry.id === "local" ? scopeText("local") : entry.label;
const hostOptions = computed(() => catalog.value.hosts.map((entry) => ({ id: entry.id, name: hostName(entry) })));
const nativeOptions = computed(() => {
    const host = editedHost.value;
    if (!host) return [];
    return projectChoices((editedProject.value?.candidates ?? []).map((candidate) => nativeProjectFacts(candidate, host)), ({ id }) => id);
});

function selectHost(id: string) {
    if (busy.value || !catalog.value.hosts.some((host) => host.id === id)) return;
    selected.value = id;
    resetStage();
}

const title = computed(() => {
    const currentAction = action.value;
    if (!currentAction) return managerText("manage");
    return managerText(currentAction);
});
const submitLabel = computed(() => {
    const currentAction = action.value;
    if (currentAction === "remove") return managerText("confirm");
    if (currentAction === "link" || currentAction === "continue") return managerText(currentAction);
    return common("save");
});
function projectStatus(item: ManagedProject) {
    if (optimistic.value?.action === "link" && item === optimistic.value.optimistic) return managerText("linked");
    if (item.message) return displayDiagnostic(item.message);
    return item.native === "linked" ? "" : managerText(item.native);
}
function membership(kind: "active" | "archived", count: number | null) {
    if (count === null) return managerText(kind === "active" ? "unknownActive" : "unknownArchived");
    return managerText(kind, { count });
}

function notify(text: LiveText, error = false) {
    notice.value = { text: typeof text === "string" && text ? () => displayDiagnostic(text) : text, error };
}

function resetStage() {
    editor.value = undefined;
    notify("");
}

async function refresh() {
    if (!current() || loading.value || busy.value || editor.value) return;
    await readCatalog();
}

async function readCatalog(): Promise<ManagedProjects | undefined> {
    const request = Symbol();
    reading.value = request;
    try {
        const next = (await ports.request("/api/projects")) as ManagedProjects;
        if (!current(request)) return;
        if (!Array.isArray(next?.hosts) || !Array.isArray(next.items))
            throw localizedError(() => managerText("invalid"));
        catalog.value = next;
        readError.value = "";
        if (!next.hosts.some(({ id }) => id === selected.value))
            selected.value = next.hosts[0]?.id ?? "";
        return next;
    } catch (error) {
        if (current(request)) readError.value = diagnosticText(error);
        return undefined;
    } finally {
        if (reading.value === request) reading.value = undefined;
    }
}

function open() {
    if (!dialog.value || dialog.value.open || ports.locked()) return;
    selected.value = ports.selectedHost().replace(/^host:/, "");
    dialog.value.showModal();
    interval = window.setInterval(refresh, 4500);
    void refresh();
}

function clear() {
    window.clearInterval(interval);
    reading.value = undefined;
    busy.value = false;
    readError.value = "";
    catalog.value = empty;
    if (optimistic.value) showOptimistic();
    resetStage();
}

function close() {
    if (!busy.value && !editor.value) dialog.value?.close();
}

function cancel(event: Event) {
    if (!busy.value && !editor.value) return;
    event.preventDefault();
    if (!busy.value) void showList("discard");
}

async function showList(reason: "discard" | "failedPreview" | "submit", trigger = editor.value?.trigger) {
    editor.value = undefined;
    if (reason === "discard") notify("");
    await nextTick();
    const fallback = dialog.value?.querySelector<HTMLElement>("#project-manager-host");
    (trigger?.isConnected ? trigger : fallback)?.focus();
}

async function edit(next: ProjectEditor) {
    editor.value = { ...next, submission: shallowReactive(next.submission) };
    notify("");
    await focusEditor();
}

async function focusEditor() {
    await nextTick();
    const control =
        dialog.value?.querySelector<HTMLElement>("[data-project-focus]") ??
        dialog.value?.querySelector<HTMLElement>("[data-project-cancel]");
    control?.focus();
}

function create() {
    if (!host.value?.canCreate) return;
    const submission: ProjectSubmission = {
        action: "create",
        hostId: host.value.id,
        operationId: crypto.randomUUID(),
        name: "",
        path: "",
    };
    void edit({ submission });
}

async function withProjectAction<Result>(run: () => Promise<Result>) {
    busy.value = true;
    try {
        return await run();
    } catch (error) {
        if (current()) notify(diagnosticText(error), true);
        return undefined;
    } finally {
        busy.value = false;
    }
}

function defaultNativeId(candidates: ManagedProject["candidates"]) {
    return candidates?.length === 1 ? candidates[0]?.id ?? "" : "";
}

async function choose(action: ExistingProjectAction, project: ManagedProject, trigger: HTMLButtonElement) {
    if (busy.value || readError.value) return;
    const operationId = action === "continue" ? project.operationId : crypto.randomUUID();
    if (!operationId) return;
    const preview = action === "remove"
        ? await withProjectAction(() => ports.request(
            "/api/projects/remove-preview",
            { projectId: project.id, revision: project.revision },
            trigger,
        ) as Promise<ProjectRemovalPreview>)
        : undefined;
    if (!current()) return;
    if (action === "remove" && !preview?.token) return showList("failedPreview", trigger);
    const { id: projectId, revision, candidates } = project;
    const submission: ProjectSubmission =
        action === "continue" ? { action, operationId } : { action, operationId, projectId, revision };
    if (action === "rename") submission.name = project.name ?? "";
    if (action === "changeDirectory") submission.path = project.roots[0] ?? "";
    if (action === "link") submission.nativeId = defaultNativeId(candidates);
    if (preview) submission.token = preview.token;
    await edit({ submission, project, preview, trigger });
}

async function submit(event: SubmitEvent) {
    const entry = editor.value;
    if (!entry || busy.value) return;
    if (editedAttempt(entry.submission, entry.attempted))
        entry.submission.operationId = crypto.randomUUID();
    const { nativeId, ...draft } = entry.submission;
    const submission = nativeId ? { ...draft, nativeId } : draft;
    const { operationId, action } = submission;
    const change = action === "continue"
        ? proposals.get(operationId)
        : optimisticProject(submission, entry.project, editedHost.value?.label);
    if (change) proposals.set(operationId, change);
    busy.value = true;
    reading.value = undefined;
    notify("");
    showOptimistic(change);
    editor.value = undefined;
    try {
        const { result, failure } = await sendProject(submission, event.submitter as HTMLElement | null);
        if (current()) await settle({ ...entry, attempted: submission }, result, failure);
    } finally {
        busy.value = false;
        if (current()) {
            if (editor.value) await focusEditor();
            else await showList("submit", entry.trigger);
        }
    }
}

async function sendProject(submission: ProjectSubmission, origin: HTMLElement | null) {
    let result: ProjectOperationResult | undefined;
    try {
        result = await ports.request(
            "/api/projects/submit",
            submission,
            origin ?? undefined,
        ) as ProjectOperationResult;
    } catch (error) {
        return { failure: diagnosticText(error), result: undefined };
    }
    return typeof result?.state === "string" && Object.hasOwn(operationText.catalog, result.state)
        ? { result, failure: undefined }
        : { result: undefined, failure: () => managerText("invalidAction") };
}

function editedAttempt(submission: ProjectSubmission, attempted?: ProjectSubmission) {
    return attempted?.operationId === submission.operationId &&
        (submission.name !== attempted.name || submission.path !== attempted.path ||
            (submission.nativeId || undefined) !== attempted.nativeId);
}

function showOptimistic(change?: OptimisticProject) {
    optimistic.value = change;
    ports.showProjection(change?.projection);
}

async function settle(
    entry: ProjectEditor,
    result: ProjectOperationResult | undefined,
    failure: LiveText | undefined,
) {
    const { operationId } = entry.submission;
    const change = proposals.get(operationId);
    if (result?.state === "conflict") showOptimistic();
    const [confirmed] = await Promise.all([
        readCatalog(),
        ports.refreshed().catch(() => undefined),
    ]);
    if (!current()) return;
    showOptimistic();
    const outcome = result?.state ??
        (confirmed?.items.some((row) => row.operationId === operationId) ? "pending" :
            confirmed && confirmedProjectChange(confirmed.items, change) ? "applied" : undefined);
    if (outcome !== "pending" && (outcome || confirmed)) proposals.delete(operationId);
    if (outcome === "applied" || outcome === "pending") {
        notify(result?.message || (() => operationText(outcome)));
        return;
    }
    await restoreDraft(entry, confirmed, outcome === "conflict");
    notify(result?.message || failure || (() => operationText("conflict")), true);
}

async function restoreDraft(entry: ProjectEditor, confirmed: ManagedProjects | undefined, rejected: boolean) {
    const submission = { ...entry.submission };
    const { action } = submission;
    if (action === "remove" || action === "continue") return;
    const project = confirmed
        ? confirmed.items.find(({ id }) => id === entry.project?.id)
        : entry.project;
    if (action !== "create" && !project?.actions.includes(action)) return;
    if (rejected) submission.operationId = crypto.randomUUID();
    if (project) submission.revision = project.revision;
    await edit({ ...entry, submission, project });
}

onBeforeUnmount(() => {
    disposed = true;
    clear();
});
defineExpose({ open });
</script>
