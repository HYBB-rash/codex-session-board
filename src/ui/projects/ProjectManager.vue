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
        <form v-if="editor" ref="form" class="project-manager-form" @submit.prevent="submit">
            <p class="project-host">{{ editedHost?.label }}</p>
            <template v-if="editedProject">
                <strong>{{ editedProject.name }}</strong>
                <ul class="project-paths muted-caption">
                    <li v-for="root in editedProject.roots" :key="root">{{ root }}</li>
                </ul>
            </template>
            <label v-if="editor.action === 'create' || editor.action === 'rename'">
                项目名称
                <input
                    v-model.trim="name"
                    maxlength="255"
                    required
                    :disabled="busy"
                    data-project-focus>
            </label>
            <label v-if="editor.action === 'create' || editor.action === 'changeDirectory'">
                {{ editor.action === "create" ? "当前主机上的现有目录" : "新的登记目录" }}
                <input
                    v-model.trim="path"
                    maxlength="4096"
                    required
                    spellcheck="false"
                    :disabled="busy"
                    data-project-focus>
            </label>
            <p v-if="editor.action === 'changeDirectory'" class="reason">
                已有会话继续使用原来的工作目录。
                <template v-if="editedProject && editedProject.roots.length > 1">
                    此次更改主目录，其余登记目录保留。
                </template>
            </p>
            <template v-if="editor.action === 'remove' && editor.preview">
                <ul class="project-removal-impact">
                    <li>{{ membership("活动", editor.preview.active) }}</li>
                    <li>{{ membership("已归档", editor.preview.archived) }}</li>
                </ul>
                <p class="reason">移除项目登记并解除会话归属，保留会话历史和文件。</p>
            </template>
            <template v-if="editor.action === 'link'">
                <label v-if="editedProject?.candidates?.length">
                    原生项目入口
                    <select v-model="nativeId" required :disabled="busy" data-project-focus>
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
            <p v-if="editor.action === 'continue'" class="reason">
                先核对原有操作，只补做尚未完成的步骤。
            </p>
            <div class="dialog-actions">
                <button type="button" :disabled="busy" data-project-cancel @click="back">取消</button>
                <button
                    type="submit"
                    :class="editor.action === 'remove' ? 'primary project-remove' : 'primary'"
                    :disabled="busy">
                    {{ submitLabel }}
                </button>
            </div>
        </form>
        <template v-else>
            <div class="project-manager-bar wrap-row">
                <label>
                    主机
                    <select v-model="selected" :disabled="busy || !catalog.hosts.length" @change="chooseHost">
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
                        @toggle="menu = menu === item.id ? undefined : item.id"
                        @select="(action, target) => choose(action, item, target)" />
                </li>
            </ul>
        </template>
        <p v-if="readError" class="notice" role="alert">{{ readError }}</p>
        <p v-if="message" :class="failed ? 'notice' : 'reason'" role="status">{{ message }}</p>
        <button v-if="readError" type="button" :disabled="loading || busy" @click="refresh">
            重新读取项目
        </button>
    </section>
</dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef } from "vue";
import { errorText } from "../../error-text.js";
import type {
    ManagedProject,
    ManagedProjects,
    ProjectOperationResult,
    ProjectRemovalPreview,
    ProjectSubmission,
} from "../../extensions/project-management-types";
import type { BoardRequest } from "../controller";
import { actionLabels, ProjectActions } from "./actions";
import {
    type ExistingProjectAction,
    membership,
    type ProjectEditor,
    projectStatus,
} from "./model";

const { ports } = defineProps<{
    ports: {
        request: BoardRequest;
        selectedHost(): string;
        locked(): boolean;
        refreshed(): Promise<void>;
    };
}>();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const form = useTemplateRef<HTMLFormElement>("form");
const empty: ManagedProjects = { enabled: false, hosts: [], items: [] };
const catalog = shallowRef(empty);
const selected = ref("");
const editor = shallowRef<ProjectEditor>();
const menu = ref<string>();
const loading = ref(false);
const busy = ref(false);
const message = ref("");
const readError = ref("");
const failed = ref(false);
const name = ref("");
const path = ref("");
const nativeId = ref("");
let interval: number | undefined;
let disposed = false;
let generation = 0;
let menuFocus: HTMLButtonElement | undefined;

const host = computed(() => catalog.value.hosts.find(({ id }) => id === selected.value));
const items = computed(() => catalog.value.items.filter(({ hostId }) => hostId === selected.value));
const current = () => dialog.value?.open === true && !disposed;
const editedProject = computed(() =>
    editor.value && "project" in editor.value ? editor.value.project : undefined,
);
const editedHost = computed(() => {
    const entry = editor.value;
    const id = entry?.action === "create" ? entry.hostId : editedProject.value?.hostId;
    return catalog.value.hosts.find((item) => item.id === id);
});
const title = computed(() => {
    const action = editor.value?.action;
    if (!action) return "项目管理";
    return action === "create" ? "新建项目" : actionLabels[action];
});
const submitLabel = computed(() => {
    const action = editor.value?.action;
    if (action === "remove") return "确认移除项目";
    if (action === "link" || action === "continue") return actionLabels[action];
    return "保存";
});

function notify(text: string, error = false) {
    message.value = text;
    failed.value = error;
}

function chooseHost() {
    menu.value = undefined;
    notify("");
}

async function refresh() {
    if (!current() || loading.value || busy.value || editor.value) return;
    const request = ++generation;
    loading.value = true;
    try {
        const next = (await ports.request("/api/projects")) as ManagedProjects;
        if (!current() || generation !== request) return;
        if (!Array.isArray(next?.hosts) || !Array.isArray(next.items))
            throw new Error("项目列表回执无效");
        catalog.value = next;
        readError.value = "";
        if (!next.hosts.some(({ id }) => id === selected.value))
            selected.value = next.hosts[0]?.id ?? "";
        if (!next.items.some(({ id, actions }) => id === menu.value && actions.length))
            menu.value = undefined;
    } catch (error) {
        if (current() && generation === request) readError.value = errorText(error);
    } finally {
        if (generation === request) loading.value = false;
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
    generation++;
    window.clearInterval(interval);
    loading.value = false;
    busy.value = false;
    readError.value = "";
    editor.value = undefined;
    menu.value = undefined;
    catalog.value = empty;
    menuFocus = undefined;
    notify("");
}

function close() {
    if (!busy.value) dialog.value?.close();
}

function cancel(event: Event) {
    if (busy.value || editor.value || menu.value) {
        event.preventDefault();
        if (busy.value) return;
        if (editor.value) void back();
        else void closeMenu();
    }
}

async function back() {
    editor.value = undefined;
    notify("");
    await refocusRow();
}

async function refocusRow() {
    await nextTick();
    const target = menuFocus?.isConnected ? menuFocus : dialog.value?.querySelector("select");
    target?.focus();
}

async function closeMenu() {
    const row = dialog.value?.querySelector<HTMLButtonElement>(
        '.project-more[aria-expanded="true"]',
    );
    menu.value = undefined;
    await nextTick();
    row?.focus();
}

async function edit(next: ProjectEditor) {
    menu.value = undefined;
    editor.value = next;
    const project = "project" in next ? next.project : undefined;
    name.value = project?.name ?? "";
    path.value = project?.roots[0] ?? "";
    nativeId.value = project?.candidates?.length === 1 ? project.candidates[0]?.id ?? "" : "";
    notify("");
    await nextTick();
    const control =
        form.value?.querySelector<HTMLElement>("[data-project-focus]") ??
        form.value?.querySelector<HTMLElement>("[data-project-cancel]");
    control?.focus();
}

function create() {
    if (!host.value?.canCreate) return;
    menuFocus = undefined;
    void edit({ action: "create", hostId: host.value.id, operationId: crypto.randomUUID() });
}

async function removePreview(project: ManagedProject, origin: HTMLElement) {
    busy.value = true;
    try {
        return (await ports.request(
            "/api/projects/remove-preview",
            { projectId: project.id, revision: project.revision },
            origin,
        )) as ProjectRemovalPreview;
    } catch (error) {
        if (current()) notify(errorText(error), true);
        return;
    } finally {
        busy.value = false;
    }
}

async function choose(action: ExistingProjectAction, project: ManagedProject, origin: HTMLElement) {
    if (busy.value || readError.value) return;
    menuFocus = origin.closest(".project-actions")?.querySelector(".project-more") ?? undefined;
    const operationId = action === "continue" ? project.operationId : crypto.randomUUID();
    if (!operationId) return;
    const preview = action === "remove" ? await removePreview(project, origin) : undefined;
    if (!current()) return;
    if (action === "remove" && !preview?.token) {
        menu.value = undefined;
        void refocusRow();
        return;
    }
    await edit({ action, operationId, project, ...(preview ? { preview } : {}) });
}

function payload(entry: ProjectEditor): ProjectSubmission {
    const { action, operationId } = entry;
    if (entry.action === "create")
        return { action, operationId, hostId: entry.hostId, name: name.value, path: path.value };
    if (entry.action === "continue") return { action, operationId };
    const { id: projectId, revision } = entry.project;
    const target = { action, operationId, projectId, revision };
    if (entry.action === "rename") return { ...target, name: name.value };
    if (entry.action === "changeDirectory") return { ...target, path: path.value };
    if (entry.action === "remove" && entry.preview) return { ...target, token: entry.preview.token };
    return { ...target, ...(nativeId.value ? { nativeId: nativeId.value } : {}) };
}

function operationMessage(result: ProjectOperationResult) {
    if (result.message) return result.message;
    if (result.state === "applied") return "项目已同步。";
    return result.state === "pending" ? "同步待确认。" : "项目已有变化，请重新核对后操作。";
}

async function submit(event: SubmitEvent) {
    const entry = editor.value;
    if (!entry || busy.value) return;
    busy.value = true;
    notify("正在核对项目同步…");
    try {
        const result = (await ports.request(
            "/api/projects/submit",
            payload(entry),
            (event.submitter as HTMLElement | null) ?? undefined,
        )) as ProjectOperationResult;
        if (!current()) return;
        if (!["applied", "conflict", "pending"].includes(result?.state)) {
            throw new Error("项目操作回执无效，请继续核对同一次操作。");
        }
        editor.value = undefined;
        notify(operationMessage(result), result.state === "conflict");
        void ports.refreshed();
        await nextTick();
        dialog.value?.querySelector("select")?.focus();
    } catch (error) {
        if (current()) notify(errorText(error), true);
    } finally {
        busy.value = false;
        if (current() && !editor.value) await refresh();
    }
}

onBeforeUnmount(() => {
    disposed = true;
    clear();
});
defineExpose({ open });
</script>
