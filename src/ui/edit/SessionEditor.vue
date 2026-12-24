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
        v-if="sticky && active"
        ref="paper"
        :card="active.card"
        :ports="active.ports.reason"
        @busy="busy = $event"
        @close="dismiss" />
    <form v-else id="edit-form" @submit.prevent="submit('save')">
        <h2 id="editor-heading">{{ renaming ? "修改会话标题" : "编辑备注" }}</h2>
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
            <label for="note">备注（可选）</label>
            <textarea
                id="note"
                :value="note"
                maxlength="2000"
                :readonly="busy"
                placeholder="记录下一步"
                @input="changeNote(($event.target as HTMLTextAreaElement).value)"></textarea>
        </template>
        <div id="notice" class="notice" role="alert">{{ notice }}</div>
        <div class="dialog-actions">
            <button v-if="failed" type="button" :disabled="busy" @click="submit('refresh')">
                重新核对
            </button>
            <button id="cancel" type="button" :disabled="busy" @click="cancel">{{ renaming ? "关闭" : "取消" }}</button>
            <button v-if="!renaming" id="save" type="submit" class="primary" :disabled="busy">
                保存备注
            </button>
        </div>
    </form>
</dialog>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { errorText } from "../../error-text";
import type { BoardSession } from "../session";
import type { DictationShortcut } from "./board-voice";
import { readDraft, titleDraft, writeDraft } from "./drafts";
import type { CardField, EditorPorts } from "./edits";
import StickyEditor from "./StickyEditor.vue";

const props = defineProps<{ confirmBeforeClose?: boolean }>();
const dialog = ref<HTMLDialogElement>();
type Edit = {
    visit: symbol;
    card: BoardSession;
    ports: EditorPorts;
    field: CardField;
    fromMic: boolean;
};
const active = shallowRef<Edit>();
const paper = ref<InstanceType<typeof StickyEditor>>();
const sticky = computed(() => active.value?.field === "edit-defer-reason");
const renaming = computed(() => active.value?.field === "rename");
const session = computed(() => active.value?.card);
const title = ref("");
const awaitingRename = ref<string>();
const renameLocked = computed(() => {
    if (!awaitingRename.value) return false;
    const edit = active.value;
    return title.value.trim() !== awaitingRename.value || !edit?.ports.rename?.canRetry(edit.card);
});
const editedNote = ref<string>();
const note = computed(() => editedNote.value ?? session.value?.note ?? "");
const notice = ref("");
const busy = ref(false);
const failed = ref(false);
let retained: string | null = null;

async function open(card: BoardSession, ports: EditorPorts, field: CardField, shortcut?: DictationShortcut) {
    if (active.value || !dialog.value || !ports.present(card)) return;
    const visit = Symbol();
    active.value = { card, ports, field, visit, fromMic: !!shortcut };
    if (renaming.value) {
        title.value = titleDraft(card) ?? card.title;
        if (title.value !== card.title) notice.value = "已恢复未保存的标题，请核对。";
    } else if (!sticky.value) loadFields(card);
    await nextTick();
    if (active.value?.visit !== visit || !dialog.value) return;
    dialog.value.showModal();
    if (paper.value) return paper.value.reveal(shortcut);
    const selector = renaming.value ? "#cloud-title" : "#note";
    dialog.value.querySelector<HTMLElement>(selector)?.focus();
}

function loadFields(card: BoardSession) {
    retained = readDraft(card);
    editedNote.value = retained ?? undefined;
    if (retained !== null) notice.value = "已恢复上次未保存的备注，请核对后保存。";
}

watch(
    () => active.value && !active.value.ports.present(active.value.card),
    (revoked) => {
        if (revoked) {
            retainInterruptedTitle();
            dismiss();
        }
    },
    { flush: "sync" },
);

function retainInterruptedTitle() {
    const card = session.value;
    if (!card) return;
    if (renaming.value && title.value !== card.title) titleDraft(card, title.value);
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
    retained = null;
    if (edit) edit.ports.closed(edit.card, edit.field, edit.fromMic);
}

function applyLatest(edit: Edit, latest: BoardSession) {
    if (active.value !== edit) return;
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
    const { card, ports } = edit;
    const current = () => ports.present(card) && (!props.confirmBeforeClose || active.value?.visit === edit.visit);
    const content = note.value;
    writeDraft(card, content);
    busy.value = true;
    try {
        const saving = ports.save(card, content);
        if (!props.confirmBeforeClose) dismiss();
        await saving;
        if (!current()) return;
        writeDraft(card, null);
        if (props.confirmBeforeClose) dismiss();
    } catch (error) {
        if (!current()) return;
        const message = `修改未保存，草稿已保留。${errorText(error)}`;
        if (props.confirmBeforeClose) {
            failed.value = true;
            notice.value = message;
        }
        ports.failed(message, card);
    } finally {
        if (active.value?.visit === edit.visit) busy.value = false;
    }
}

defineExpose({ open });
onBeforeUnmount(() => {
    retainInterruptedTitle();
    active.value = undefined;
});
</script>
