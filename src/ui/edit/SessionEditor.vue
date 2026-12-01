<template>
<dialog
    ref="dialog"
    id="editor"
    aria-labelledby="editor-heading"
    :closedby="busy ? 'none' : 'closerequest'"
    @keydown.esc="busy && $event.preventDefault()"
    @cancel.prevent="cancel"
    @close="closed">
    <form ref="form" id="edit-form" @submit.prevent="save">
        <h2 id="editor-heading">调整工作状态</h2>
        <div id="dialog-title" class="dialog-title">
            {{ session?.title }}{{ session?.remote ? ` · ${session.hostLabel}` : "" }}
        </div>
        <label for="state">状态</label>
        <select
            id="state"
            :value="state"
            required
            :disabled="busy"
            @change="state = ($event.target as HTMLSelectElement).value">
            <option v-if="session?.state === null" value="" disabled>选择状态</option>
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
                @input="changeDeferReason(($event.target as HTMLTextAreaElement).value)"></textarea>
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
            <button v-if="failed" type="button" :disabled="busy" @click="refresh">
                重新核对
            </button>
            <button id="cancel" type="button" :disabled="busy" @click="cancel">取消</button>
            <button
                id="save"
                type="submit"
                class="primary"
                :disabled="busy"
                @click.prevent="form?.reportValidity() && save()">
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
import type { EditorPorts } from "./edits";

const dialog = ref<HTMLDialogElement>();
const form = ref<HTMLFormElement>();
const active = shallowRef<{ card: BoardSession; ports: EditorPorts }>();
const session = computed(() => active.value?.card);
const states = shallowRef<Record<string, string>>({});
const state = ref("");
const note = ref("");
const deferReason = ref("");
const notice = ref("");
const busy = ref(false);
const failed = ref(false);
let retained: string | null = null;
let noteEdited = false;
let deferReasonEdited = false;

async function open(
    card: BoardSession,
    options: Record<string, string>,
    ports: EditorPorts,
    target?: string,
) {
    if (active.value || !dialog.value) return;
    active.value = { card, ports };
    states.value = options;
    retained = readDraft(card);
    noteEdited = retained !== null;
    note.value = retained ?? card.note;
    deferReason.value = card.deferReason ?? "";
    deferReasonEdited = false;
    state.value = target || card.state || "";
    failed.value = false;
    notice.value = retained === null ? "" : "已恢复上次未保存的备注，请核对当前状态后保存。";
    dialog.value.showModal();
    await nextTick();
    const field = state.value === "deferred" ? "#defer-reason" : "#note";
    dialog.value?.querySelector<HTMLTextAreaElement>(field)?.focus();
}

function changeDeferReason(value: string) {
    deferReasonEdited = true;
    deferReason.value = value;
}

function changeNote(value: string) {
    noteEdited = true;
    note.value = value;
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
    if (state.value !== "deferred") return;
    const reason = deferReason.value.trim();
    if (!reason) {
        notice.value = "请填写搁置原因";
        dialog.value?.querySelector<HTMLTextAreaElement>("#defer-reason")?.focus();
    }
    return reason;
}

function retainFailedNote(card: BoardSession) {
    if (!noteEdited) return " 请重新核对当前状态和备注。";
    retained = note.value;
    return writeDraft(card, note.value)
        ? " 备注草稿已保留，请重新核对后保存。"
        : " 备注仍在编辑框中，请保留后重新核对。";
}

async function save() {
    const edit = active.value;
    if (
        !edit ||
        busy.value ||
        (!Object.hasOwn(states.value, state.value) && state.value !== "auto")
    )
        return;
    const reason = reasonForSave();
    if (reason === "") return;
    busy.value = true;
    notice.value = "";
    const { card, ports } = edit;
    try {
        await ports.save(card, state.value === "auto" ? null : state.value, note.value, reason);
        if (active.value !== edit) return;
        writeDraft(card, null);
        dismiss();
    } catch (error) {
        if (active.value !== edit) return;
        failed.value = true;
        notice.value = (error as Error).message + retainFailedNote(card);
    } finally {
        busy.value = false;
    }
}

async function refresh() {
    const edit = active.value;
    if (!edit || busy.value) return;
    busy.value = true;
    try {
        const latest = await edit.ports.refresh(edit.card);
        if (active.value !== edit) return;
        active.value = { ...edit, card: latest };
        state.value = latest.state || "";
        if (!noteEdited) note.value = latest.note;
        if (!deferReasonEdited) deferReason.value = latest.deferReason ?? "";
        failed.value = false;
        notice.value = noteEdited
            ? "已读取当前状态，备注草稿已保留。请核对后保存。"
            : "已读取当前状态和备注，请核对后保存。";
    } catch (error) {
        notice.value = (error as Error).message;
    } finally {
        busy.value = false;
    }
}

defineExpose({ open, close: () => dialog.value?.close() });
onBeforeUnmount(() => {
    active.value = undefined;
});
</script>
