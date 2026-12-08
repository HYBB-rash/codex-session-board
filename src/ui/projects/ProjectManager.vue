<template>
<dialog
    id="project-manager"
    ref="dialog"
    aria-labelledby="project-manager-title"
    @cancel="cancel"
    @close="clear"
    :closedby="busy ? 'none' : 'any'">
    <section class="project-manager-content" :aria-busy="busy || loading">
        <header class="project-manager-header wrap-row">
            <h2 id="project-manager-title">{{ title }}</h2>
            <button type="button" class="quiet" :disabled="busy" @click="close">关闭</button>
        </header>
        <form v-if="editor" class="project-manager-form" @submit.prevent="submit">
            <p class="project-host">{{ editedHost?.label }}</p>
            <template v-if="editedProject">
                <strong>{{ editedProject.name }}</strong>
                <ul class="project-paths muted-caption">
                    <li v-for="root in editedProject.roots" :key="root">{{ root }}</li>
                </ul>
            </template>
            <label v-for="field in inputFields" :key="field">
                {{ field === "name" ? "项目名称" : directoryLabel }}
                <input
                    v-model.trim="editor.submission[field]"
                    :maxlength="field === 'name' ? 255 : 4096"
                    :spellcheck="field === 'path' ? 'false' : undefined"
                    required
                    :disabled="busy"
                    data-project-focus>
            </label>
            <p v-if="action === 'changeDirectory'" class="reason">
                已有会话继续使用原来的工作目录。
                <template v-if="editedProject && editedProject.roots.length > 1">
                    此次更改主目录，其余登记目录保留。
                </template>
            </p>
            <template v-if="action === 'remove' && editor.preview">
                <ul class="project-removal-impact">
                    <li>{{ membership("活动", editor.preview.active) }}</li>
                    <li>{{ membership("已归档", editor.preview.archived) }}</li>
                </ul>
                <p class="reason">移除项目登记并解除会话归属，保留会话历史和文件。</p>
            </template>
            <template v-if="action === 'link'">
                <label v-if="editedProject?.candidates?.length">
                    原生项目入口
                    <select v-model="editor.submission.nativeId" required :disabled="busy" data-project-focus>
                        <option value="" disabled>请选择要关联的入口</option>
                        <option
                            v-for="candidate in editedProject.candidates"
                            :key="candidate.id"
                            :value="candidate.id">
                            {{ candidate.name }} · {{ candidate.path }}
                        </option>
                    </select>
                </label>
                <p class="reason">关联后，原有会话仍归属于远端项目。</p>
            </template>
            <p v-if="action === 'continue'" class="reason">
                先核对原有操作，只补做尚未完成的步骤。
            </p>
            <div class="dialog-actions">
                <button type="button" :disabled="busy" data-project-cancel @click="showList('discard')">取消</button>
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
                <label>
                    主机
                    <select v-model="selected" :disabled="busy || !catalog.hosts.length" @change="resetStage">
                        <option v-for="entry in catalog.hosts" :key="entry.id" :value="entry.id">
                            {{ entry.label }}
                        </option>
                    </select>
                </label>
                <button
                    type="button"
                    class="primary"
                    :disabled="busy || Boolean(readError) || !host?.canCreate"
                    @click="create">
                    ＋ 新建项目
                </button>
            </div>
            <p v-if="host?.reason" class="reason">{{ host.reason }}</p>
            <p v-if="!catalog.enabled && !loading && !readError" class="reason">
                当前 Codex 构建尚未验证项目管理。
            </p>
            <p v-if="loading && !catalog.hosts.length" role="status">正在读取项目…</p>
            <p v-else-if="!readError && !items.length" class="reason">当前主机没有可显示的项目。</p>
            <ul v-else class="project-manager-list">
                <li v-for="item in items" :key="item.id" class="project-manager-row">
                    <div class="project-manager-info">
                        <strong>{{ item.name }}</strong>
                        <ul class="project-paths muted-caption">
                            <li v-for="root in item.roots" :key="root">{{ root }}</li>
                        </ul>
                        <p v-if="projectStatus(item)" class="project-status">{{ projectStatus(item) }}</p>
                    </div>
                    <ProjectActions
                        :project="item"
                        :expanded="menu === item.id"
                        :disabled="busy || Boolean(readError)"
                        @toggle="stage = menu === item.id ? undefined : { menu: item.id }"
                        @select="(action, target) => choose(action, item, target)" />
                </li>
            </ul>
        </template>
        <p v-if="readError" class="notice" role="alert">{{ readError }}</p>
        <p v-if="notice.text" :class="notice.error ? 'notice' : 'reason'" role="status">{{ notice.text }}</p>
        <button v-if="readError" type="button" :disabled="loading || busy" @click="refresh">
            重新读取项目
        </button>
    </section>
</dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowReactive, shallowRef, useTemplateRef } from "vue";
import { errorText } from "../../error-text.js";
import type {
    ManagedProject,
    ManagedProjects,
    ProjectOperationResult,
    ProjectRemovalPreview,
    ProjectSubmission,
} from "../../extensions/project-management-types";
import type { BoardRequest } from "../controller";
import { actionLabels, type ExistingProjectAction, ProjectActions } from "./actions";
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
const stage = shallowRef<ProjectEditor | { menu: string }>();
const editor = computed(() => stage.value && "submission" in stage.value ? stage.value : undefined);
const menu = computed(() => stage.value && "menu" in stage.value ? stage.value.menu : undefined);
const reading = shallowRef<symbol>();
const loading = computed(() => reading.value !== undefined);
const busy = ref(false);
const notice = shallowRef({ text: "", error: false });
const readError = ref("");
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
const directoryLabel = computed(() => action.value === "create" ? "当前主机上的现有目录" : "新的登记目录");
const editedProject = computed(() => editor.value?.project);
const editedHost = computed(() => {
    const id = editor.value?.submission.hostId ?? editedProject.value?.hostId;
    return catalog.value.hosts.find((item) => item.id === id);
});
const title = computed(() => {
    const currentAction = action.value;
    if (!currentAction) return "项目管理";
    return currentAction === "create" ? "新建项目" : actionLabels[currentAction];
});
const submitLabel = computed(() => {
    const currentAction = action.value;
    if (currentAction === "remove") return "确认移除项目";
    if (currentAction === "link" || currentAction === "continue") return actionLabels[currentAction];
    return "保存";
});
const nativeStatus = {
    linked: "",
    unlinked: "原生目录尚未关联",
    ambiguous: "请选择要关联的原生项目",
    pending: "同步待确认",
};
const projectStatus = (item: ManagedProject) => item.message || nativeStatus[item.native];
const membership = (label: string, count: number | null) =>
    count === null ? `${label}会话数量暂无法核对` : `${count} 个${label}会话`;

function notify(text: string, error = false) {
    notice.value = { text, error };
}

function resetStage() {
    stage.value = undefined;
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
            throw new Error("项目列表回执无效");
        catalog.value = next;
        readError.value = "";
        if (!next.hosts.some(({ id }) => id === selected.value))
            selected.value = next.hosts[0]?.id ?? "";
        if (menu.value !== undefined && !next.items.some(({ id, actions }) => id === menu.value && actions.length))
            stage.value = undefined;
        return next;
    } catch (error) {
        if (current(request)) readError.value = errorText(error);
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
    if (!busy.value) dialog.value?.close();
}

function cancel(event: Event) {
    if (!busy.value && !editor.value && !menu.value) return;
    event.preventDefault();
    if (!busy.value) void showList(editor.value ? "discard" : "menu");
}

async function showList(
    reason: "discard" | "menu" | "failedPreview" | "submit",
    trigger = editor.value?.trigger,
) {
    const target = reason === "menu"
        ? dialog.value?.querySelector<HTMLButtonElement>('.project-more[aria-expanded="true"]')
        : trigger;
    stage.value = undefined;
    if (reason === "discard") notify("");
    await nextTick();
    const fallback = reason === "menu" ? undefined : dialog.value?.querySelector("select");
    (target?.isConnected ? target : fallback)?.focus();
}

async function edit(next: ProjectEditor) {
    stage.value = { ...next, submission: shallowReactive(next.submission) };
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
        if (current()) notify(errorText(error), true);
        return undefined;
    } finally {
        busy.value = false;
    }
}

function defaultNativeId(candidates: ManagedProject["candidates"]) {
    return candidates?.length === 1 ? candidates[0]?.id ?? "" : "";
}

async function choose(action: ExistingProjectAction, project: ManagedProject, origin: HTMLElement) {
    if (busy.value || readError.value) return;
    const trigger = origin
        .closest(".project-actions")
        ?.querySelector<HTMLButtonElement>(".project-more");
    const operationId = action === "continue" ? project.operationId : crypto.randomUUID();
    if (!operationId) return;
    const preview = action === "remove"
        ? await withProjectAction(() => ports.request(
            "/api/projects/remove-preview",
            { projectId: project.id, revision: project.revision },
            origin,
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

const operationMessages = {
    applied: "项目已同步。",
    pending: "同步待确认。",
    conflict: "项目已有变化，请重新核对后操作。",
} satisfies Record<ProjectOperationResult["state"], string>;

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
    stage.value = undefined;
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
        return { failure: errorText(error), result: undefined };
    }
    return typeof result?.state === "string" && Object.hasOwn(operationMessages, result.state)
        ? { result, failure: undefined }
        : { result: undefined, failure: "项目操作回执无效，请继续核对同一次操作。" };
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
    failure: string | undefined,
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
        notify(result?.message || operationMessages[outcome]);
        return;
    }
    await restoreDraft(entry, confirmed, outcome === "conflict");
    notify(result?.message || failure || operationMessages.conflict, true);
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
