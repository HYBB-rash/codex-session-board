<template>
<dialog
    ref="dialog"
    id="editor"
    aria-labelledby="editor-heading"
    :closedby="busy ? 'none' : 'closerequest'"
    @keydown.esc="busy && $event.preventDefault()"
    @cancel.prevent="cancel"
    @close="closed">
    <form id="edit-form" @submit.prevent="submit('save')">
        <h2 id="editor-heading">{{ active?.fixedState ? "移入待处理" : "调整工作状态" }}</h2>
        <div id="dialog-title" class="dialog-title muted-caption">
            {{ session?.title }}{{ session?.remote ? ` · ${session.hostLabel}` : "" }}
        </div>
        <template v-if="session?.canRename && active?.ports.rename && !active.fixedState">
            <label for="cloud-title">会话标题</label>
            <input id="cloud-title" v-model="title" type="text" maxlength="200" :readonly="busy">
            <button
                id="cloud-rename"
                type="button"
                class="quiet"
                :disabled="busy || !title.trim() || title.trim() === session.title"
                @click="rename">
                保存标题
            </button>
        </template>
        <label v-if="!active?.fixedState" for="state">状态</label>
        <select
            v-if="!active?.fixedState"
            id="state"
            :value="state"
            required
            :disabled="busy"
            @change="state = ($event.target as HTMLSelectElement).value">
            <option v-if="session?.cloudSource" value="auto">未归列</option>
            <option v-else-if="session?.state === null" value="" disabled>选择状态</option>
            <option
                v-for="(label, value) in states"
                :key="value"
                :value="value"
                :disabled="value === 'deferred' && session?.canDefer === false">
                {{ label }}
            </option>
        </select>
        <template v-if="state === 'deferred'">
            <label for="defer-reason">搁置原因（必填）</label>
            <textarea
                id="defer-reason"
                :value="deferReason"
                maxlength="2000"
                required
                :readonly="busy"
                @input="editedDeferReason = ($event.target as HTMLTextAreaElement).value"></textarea>
        </template>
        <label for="note">备注（可选）</label>
        <textarea
            id="note"
            :value="note"
            maxlength="2000"
            :readonly="busy"
            placeholder="记录下一步"
            @input="changeNote(($event.target as HTMLTextAreaElement).value)"></textarea>
        <div id="reason" class="reason">{{ session?.placementReason || session?.reason }}</div>
        <div id="notice" class="notice" role="alert">{{ notice }}</div>
        <div class="dialog-actions">
            <button v-if="failed" type="button" :disabled="busy" @click="submit('refresh')">
                重新核对
            </button>
            <button id="cancel" type="button" :disabled="busy" @click="cancel">取消</button>
            <button id="save" type="submit" class="primary" :disabled="busy">
                保存状态
            </button>
        </div>
    </form>
</dialog>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef } from "vue";
import type { BoardSession } from "../session";
import { readDraft, writeDraft } from "./drafts";
import { type EditorPorts, stateEdit } from "./edits";

const dialog = ref<HTMLDialogElement>();
type Edit = { card: BoardSession; ports: EditorPorts; fixedState: "deferred" | undefined };
const active = shallowRef<Edit>();
const session = computed(() => active.value?.card);
const states = shallowRef<Record<string, string>>({});
const state = ref("");
const title = ref("");
const editedNote = ref<string>();
const editedDeferReason = ref<string>();
const note = computed(() => editedNote.value ?? session.value?.note ?? "");
const deferReason = computed(() => editedDeferReason.value ?? session.value?.deferReason ?? "");
const notice = ref("");
const busy = ref(false);
const failed = ref(false);
let retained: string | null = null;

async function open(
    card: BoardSession,
    options: Record<string, string>,
    ports: EditorPorts,
    target?: string | { fixedState: "deferred" },
) {
    if (active.value || !dialog.value) return;
    const fixedState = typeof target === "object" ? target.fixedState : undefined;
    active.value = { card, ports, fixedState };
    states.value = options;
    retained = readDraft(card);
    editedNote.value = retained ?? undefined;
    editedDeferReason.value = undefined;
    title.value = card.title;
    state.value = (typeof target === "string" ? target : fixedState) || editorState(card);
    failed.value = false;
    notice.value = retained === null ? "" : "已恢复上次未保存的备注，请核对当前状态后保存。";
    dialog.value.showModal();
    await nextTick();
    const field = state.value === "deferred" ? "#defer-reason" : "#note";
    dialog.value?.querySelector<HTMLTextAreaElement>(field)?.focus();
}

function changeNote(value: string) {
    editedNote.value = value;
    if (session.value) writeDraft(session.value, value);
}

function cancel() {
    if (busy.value || !session.value) return;
    writeDraft(session.value, retained);
    dismiss();
}

function dismiss() {
    busy.value = false;
    dialog.value?.close();
    closed();
}

function closed() {
    if (dialog.value?.open) return;
    if (busy.value && session.value) {
        dialog.value?.showModal();
        return;
    }
    const edit = active.value;
    active.value = undefined;
    if (edit) edit.ports.closed(edit.card);
}

function reasonForSave() {
    if (!Object.hasOwn(states.value, state.value) && state.value !== "auto") return "";
    if (state.value !== "deferred") return;
    const reason = deferReason.value.trim();
    if (!reason) {
        notice.value = "请填写搁置原因";
        dialog.value?.querySelector<HTMLTextAreaElement>("#defer-reason")?.focus();
    }
    return reason;
}

function retainFailedNote(card: BoardSession) {
    if (editedNote.value === undefined) return " 请重新核对当前状态和备注。";
    retained = editedNote.value;
    return writeDraft(card, retained)
        ? " 备注草稿已保留，请重新核对后保存。"
        : " 备注仍在编辑框中，请保留后重新核对。";
}

function applyLatest(edit: Edit, latest: BoardSession) {
    if (active.value !== edit) return;
    active.value = { ...edit, card: latest };
    state.value = edit.fixedState || editorState(latest);
    failed.value = false;
    notice.value =
        editedNote.value === undefined
            ? "已读取当前状态和备注，请核对后保存。"
            : "已读取当前状态，备注草稿已保留。请核对后保存。";
}

function editorState(card: BoardSession) {
    return card.state ?? (card.cloudSource ? "auto" : "");
}

async function rename() {
    const edit = active.value;
    if (!edit?.ports.rename || busy.value) return;
    busy.value = true;
    notice.value = "";
    try {
        const confirmed = await edit.ports.rename(edit.card, title.value);
        if (active.value !== edit) return;
        active.value = { ...edit, card: { ...edit.card, title: confirmed } };
        title.value = confirmed;
        notice.value = "会话标题已保存。";
    } catch (error) {
        if (active.value === edit) notice.value = (error as Error).message;
    } finally {
        busy.value = false;
    }
}

async function submit(action: "save" | "refresh") {
    const edit = active.value;
    if (!edit || busy.value) return;
    const saving = action === "save";
    const reason = saving ? reasonForSave() : undefined;
    if (reason === "") return;
    busy.value = true;
    if (saving) notice.value = "";
    const { card, ports } = edit;
    try {
        if (!saving) {
            applyLatest(edit, await ports.refresh(card));
            return;
        }
        const request = stateEdit(card, state.value === "auto" ? null : state.value, note.value, reason);
        await ports.save(card, request);
        if (active.value !== edit) return;
        writeDraft(card, null);
        dismiss();
    } catch (error) {
        if (!saving) notice.value = (error as Error).message;
        else if (active.value === edit) {
            failed.value = true;
            notice.value = (error as Error).message + retainFailedNote(card);
        }
    } finally {
        busy.value = false;
    }
}

defineExpose({ open, close: () => dialog.value?.close() });
onBeforeUnmount(() => {
    active.value = undefined;
});
</script>
