<template>
<dialog
    ref="dialog"
    id="editor"
    :aria-labelledby="sticky ? undefined : 'editor-heading'"
    :aria-label="sticky ? '编辑搁置原因 · ' + session?.title : undefined"
    :class="{ 'sticky-dialog': sticky }"
    :aria-busy="busy"
    :closedby="busy ? 'none' : 'closerequest'"
    @keydown.esc="busy && $event.preventDefault()"
    @cancel.prevent="requestClose"
    @close="closed">
    <StickyEditor
        v-if="sticky && active?.ports.reason"
        ref="paper"
        :card="active.card"
        :ports="active.ports.reason"
        @busy="busy = $event"
        @close="dismiss" />
    <form v-else id="edit-form" @submit.prevent="submit('save')">
        <h2 id="editor-heading">{{ renaming ? "修改会话标题" : deferring ? "移入待处理" : "编辑备注" }}</h2>
        <div id="dialog-title" class="dialog-title muted-caption">
            {{ session?.title }}{{ session?.remote ? ` · ${session.hostLabel}` : "" }}
        </div>
        <template v-if="renaming">
            <label for="cloud-title">会话标题</label>
            <input id="cloud-title" v-model="title" type="text" maxlength="200" :readonly="busy">
            <button
                id="cloud-rename"
                type="button"
                class="quiet"
                :disabled="busy || renameLocked || !title.trim() || title.trim() === session?.title"
                @click="rename">
                保存标题
            </button>
        </template>
        <template v-else>
            <p v-if="deferring && session?.cloudManaged" class="reason">{{ session.reason || "尚未确认当前执行状态" }} 调整管理状态不会影响实际执行。</p>
            <template v-if="deferring">
                <label for="defer-reason">搁置原因（可选）</label>
                <textarea
                    id="defer-reason"
                    :value="deferReason"
                    maxlength="2000"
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
            <div v-if="deferring && session?.placementReason" id="reason" class="reason">{{ session.placementReason }}</div>
        </template>
        <div id="notice" class="notice" role="alert">{{ notice }}</div>
        <div class="dialog-actions">
            <button v-if="failed" type="button" :disabled="busy" @click="submit('refresh')">
                重新核对
            </button>
            <button id="cancel" type="button" :disabled="busy" @click="cancel">{{ renaming ? "关闭" : "取消" }}</button>
            <button v-if="!renaming" id="save" type="submit" class="primary" :disabled="busy">
                {{ deferring ? "移入待处理" : "保存备注" }}
            </button>
        </div>
    </form>
</dialog>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { errorText } from "../../error-text";
import type { BoardSession } from "../session";
import { failedEdit, readDraft, titleDraft, writeDraft } from "./drafts";
import { type CardField, type EditorPorts, stateEdit } from "./edits";
import StickyEditor from "./StickyEditor.vue";

const props = defineProps<{ confirmBeforeClose?: boolean }>();
const dialog = ref<HTMLDialogElement>();
type Edit = {
    visit: symbol;
    card: BoardSession;
    ports: EditorPorts;
    field: CardField;
};
const active = shallowRef<Edit>();
const paper = ref<InstanceType<typeof StickyEditor>>();
const sticky = computed(() => active.value?.field === "edit-defer-reason");
const renaming = computed(() => active.value?.field === "rename");
const deferring = computed(() => active.value?.field === "deferred");
const session = computed(() => active.value?.card);
const title = ref("");
const awaitingRename = ref<string>();
const renameLocked = computed(() => {
    if (!awaitingRename.value) return false;
    const edit = active.value;
    return title.value.trim() !== awaitingRename.value || !edit?.ports.rename?.canRetry(edit.card);
});
const editedNote = ref<string>();
const editedDeferReason = ref<string>();
const note = computed(() => editedNote.value ?? session.value?.note ?? "");
const deferReason = computed(() => editedDeferReason.value ?? session.value?.deferReason ?? "");
const notice = ref("");
const busy = ref(false);
const failed = ref(false);
let retained: string | null = null;

async function open(card: BoardSession, ports: EditorPorts, field: CardField) {
    if (active.value || !dialog.value || !ports.present(card)) return;
    if (field === "edit-defer-reason" && !ports.reason) return;
    const visit = Symbol();
    active.value = { card, ports, field, visit };
    if (renaming.value) {
        title.value = titleDraft(card) ?? card.title;
        if (title.value !== card.title) notice.value = "已恢复未保存的标题，请核对。";
    } else if (!sticky.value) loadFields(card);
    await nextTick();
    if (active.value?.visit !== visit || !dialog.value) return;
    dialog.value.showModal();
    if (paper.value) return paper.value.reveal();
    const selector = renaming.value ? "#cloud-title" : deferring.value ? "#defer-reason" : "#note";
    dialog.value.querySelector<HTMLElement>(selector)?.focus();
}

function loadFields(card: BoardSession) {
    retained = readDraft(card);
    editedNote.value = retained ?? undefined;
    const prior = deferring.value ? failedEdit(card) : undefined;
    const recovery = prior?.state === "deferred" ? prior : undefined;
    editedDeferReason.value = recovery?.deferReason;
    failed.value = Boolean(recovery);
    notice.value = recovery?.message ?? (retained === null ? "" : "已恢复上次未保存的备注，请核对后保存。");
}

watch(
    () => active.value && !active.value.ports.present(active.value.card),
    (revoked) => {
        if (revoked) {
            retainInterruptedEdit();
            dismiss();
        }
    },
    { flush: "sync" },
);

function retainInterruptedEdit() {
    const card = session.value;
    if (!card) return;
    if (renaming.value && title.value !== card.title) titleDraft(card, title.value);
    if (!props.confirmBeforeClose || !deferring.value || editedDeferReason.value === undefined) return;
    failedEdit(card, {
        state: "deferred",
        deferReason: deferReason.value,
        message: "已恢复上次未完成的编辑，请核对后保存。",
    });
}

function changeNote(value: string) {
    editedNote.value = value;
    if (session.value) writeDraft(session.value, value);
}

function requestClose() {
    if (busy.value) return;
    if (paper.value) paper.value.requestClose();
    else cancel();
}

function cancel() {
    if (busy.value || !session.value) return;
    if (renaming.value) titleDraft(session.value, null);
    else writeDraft(session.value, retained);
    if (props.confirmBeforeClose && deferring.value) failedEdit(session.value, null);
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
    awaitingRename.value = undefined;
    title.value = "";
    failed.value = false;
    notice.value = "";
    editedNote.value = undefined;
    editedDeferReason.value = undefined;
    retained = null;
    if (edit) edit.ports.closed(edit.card, edit.field);
}

function applyLatest(edit: Edit, latest: BoardSession) {
    if (active.value !== edit) return;
    if (deferring.value && latest.state !== edit.card.state) {
        notice.value = "会话状态已变化，请关闭后重新操作。";
        return;
    }
    active.value = { ...edit, card: latest };
    failed.value = false;
    notice.value =
        editedNote.value === undefined
            ? "已读取当前状态和备注，请核对后保存。"
            : "已读取当前状态，备注草稿已保留。请核对后保存。";
}

function acceptRename(edit: Edit, confirmed: string, submitted: string) {
    awaitingRename.value = undefined;
    active.value = { ...edit, card: { ...edit.card, title: confirmed } };
    titleDraft(edit.card, null);
    if (title.value.trim() === submitted) {
        title.value = confirmed;
        notice.value = "会话标题已保存。";
    }
}

watch(
    () => {
        const edit = active.value;
        const submitted = awaitingRename.value;
        if (edit && submitted && edit.ports.rename?.confirmedTitle(edit.card) === submitted)
            return submitted;
        return undefined;
    },
    (confirmed) => {
        if (confirmed && active.value) acceptRename(active.value, confirmed, confirmed);
    },
);

async function rename() {
    const edit = active.value;
    if (!edit?.ports.rename || busy.value || renameLocked.value) return;
    awaitingRename.value = undefined;
    busy.value = true;
    notice.value = "";
    const desired = title.value.trim();
    active.value = { ...edit, card: { ...edit.card, title: desired } };
    const current = active.value;
    try {
        const confirmed = await edit.ports.rename.submit(edit.card, desired);
        if (active.value !== current) return;
        if (confirmed !== undefined) acceptRename(edit, confirmed, desired);
        else {
            active.value = edit;
            awaitingRename.value = desired;
        }
    } catch (error) {
        if (active.value === current) {
            active.value = edit;
            notice.value = errorText(error);
        }
    } finally {
        if (active.value?.visit === edit.visit) busy.value = false;
    }
}

async function refresh(edit: Edit) {
    busy.value = true;
    try {
        applyLatest(edit, await edit.ports.refresh(edit.card));
    } catch (error) {
        if (active.value === edit) notice.value = errorText(error);
    } finally {
        if (active.value?.visit === edit.visit) busy.value = false;
    }
}

async function submit(action: "save" | "refresh") {
    const edit = active.value;
    if (!edit || busy.value) return;
    if (action === "refresh") return refresh(edit);
    if (renaming.value) return rename();
    await saveEdit(edit, deferring.value ? deferReason.value.trim() || undefined : undefined);
}

async function saveEdit(edit: Edit, reason: string | undefined) {
    const { card, ports } = edit;
    const current = () => ports.present(card) && (!props.confirmBeforeClose || active.value?.visit === edit.visit);
    const content = note.value;
    const placing = deferring.value;
    const target = placing ? "deferred" : undefined;
    const request = stateEdit(card, target, content, reason);
    writeDraft(card, content);
    busy.value = true;
    try {
        const saving = ports.save(card, request);
        if (!props.confirmBeforeClose) dismiss();
        await saving;
        if (!current()) return;
        writeDraft(card, null);
        if (placing) failedEdit(card, null);
        if (props.confirmBeforeClose) dismiss();
    } catch (error) {
        if (!current()) return;
        const message = `修改未保存，草稿已保留。${errorText(error)}`;
        if (props.confirmBeforeClose) {
            failed.value = true;
            notice.value = message;
        }
        if (placing) failedEdit(card, { state: "deferred", deferReason: reason ?? "", message });
        ports.failed(message, card);
    } finally {
        if (active.value?.visit === edit.visit) busy.value = false;
    }
}

defineExpose({ open });
onBeforeUnmount(() => {
    retainInterruptedEdit();
    active.value = undefined;
});
</script>
