<template>
<dialog
    ref="dialog"
    id="editor"
    :aria-labelledby="sticky ? undefined : 'editor-heading'"
    :aria-label="sticky && session ? editorText('sticky', { title: sessionTitle(session) }) : undefined"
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
        <h2 id="editor-heading">{{ editorText(renaming ? "rename" : "editNote") }}</h2>
        <div id="dialog-title" class="dialog-title muted-caption">
            {{ session && sessionTitle(session) }}{{ session?.remote ? ` · ${sessionHost(session)}` : "" }}
        </div>
        <template v-if="renaming">
            <label for="cloud-title">{{ editorText("title") }}</label>
            <input id="cloud-title" v-model="title" :placeholder="session?.titleMissing ? sessionTitle(session) : undefined" type="text" maxlength="200" :readonly="busy">
            <button
                id="cloud-rename"
                type="button"
                class="quiet"
                :disabled="busy || renameLocked || !title.trim() || title.trim() === userSessionTitle(session)"
                @click="rename">
                {{ titleText("save") }}
            </button>
        </template>
        <template v-else>
            <label for="note">{{ editorText("note") }}</label>
            <textarea
                id="note"
                :value="note"
                maxlength="2000"
                :readonly="busy"
                :placeholder="editorText('nextStep')"
                @input="changeNote(($event.target as HTMLTextAreaElement).value)"></textarea>
        </template>
        <div id="notice" class="notice" role="alert" :data-notice="notice?.id">
            {{ notice && readText(notice.message) }}
        </div>
        <div class="dialog-actions">
            <button v-if="failed" type="button" :disabled="busy" @click="submit('refresh')">
                {{ editorText("refresh") }}
            </button>
            <button id="cancel" type="button" :disabled="busy" @click="cancel">{{ common(renaming ? "close" : "cancel") }}</button>
            <button v-if="!renaming" id="save" type="submit" class="primary" :disabled="busy">
                {{ editorText("saveNote") }}
            </button>
        </div>
    </form>
</dialog>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { common } from "../../i18n/common";
import { type LiveText, readText } from "../../i18n/core";
import { diagnosticText } from "../../i18n/diagnostics";
import { editorNotice, editorText } from "../../i18n/edit";
import { titleText } from "../../i18n/edit-title";
import { type BoardSession, sessionHost, sessionTitle, userSessionTitle, withSessionTitle } from "../session";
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
type Notice = keyof typeof editorNotice.catalog;
const notice = shallowRef<{ id: Notice | "error" | "unsaved"; message: LiveText }>();
const busy = ref(false);
const failed = ref(false);
let retained: string | null = null;

function inform(id: Notice) {
    notice.value = { id, message: () => editorNotice(id) };
}

function originalTitle(card: BoardSession) {
    return userSessionTitle(card) ?? "";
}

async function open(card: BoardSession, ports: EditorPorts, field: CardField) {
    if (active.value || !dialog.value || !ports.present(card)) return;
    const visit = Symbol();
    active.value = { card, ports, field, visit };
    if (renaming.value) {
        title.value = titleDraft(card) ?? originalTitle(card);
        if (title.value !== originalTitle(card)) inform("restoredTitle");
    } else if (!sticky.value) loadFields(card);
    await nextTick();
    if (active.value?.visit !== visit || !dialog.value) return;
    dialog.value.showModal();
    if (paper.value) return paper.value.reveal();
    const selector = renaming.value ? "#cloud-title" : "#note";
    dialog.value.querySelector<HTMLElement>(selector)?.focus();
}

function loadFields(card: BoardSession) {
    retained = readDraft(card);
    editedNote.value = retained ?? undefined;
    if (retained !== null) inform("restoredNote");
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
    if (renaming.value && title.value !== originalTitle(card)) titleDraft(card, title.value);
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
    notice.value = undefined;
    editedNote.value = undefined;
    retained = null;
    if (edit) edit.ports.closed(edit.card, edit.field);
}

function applyLatest(edit: Edit, latest: BoardSession) {
    if (active.value !== edit) return;
    active.value = { ...edit, card: latest };
    failed.value = false;
    inform(editedNote.value === undefined ? "refreshed" : "keptDraft");
}

function acceptRename(edit: Edit, confirmed: string, submitted: string) {
    awaitingRename.value = undefined;
    active.value = { ...edit, card: withSessionTitle(edit.card, confirmed) };
    titleDraft(edit.card, null);
    if (title.value.trim() === submitted) {
        title.value = confirmed;
        inform("titleSaved");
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
    notice.value = undefined;
    const desired = title.value.trim();
    active.value = { ...edit, card: withSessionTitle(edit.card, desired) };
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
            notice.value = { id: "error", message: diagnosticText(error) };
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
        if (active.value === edit) notice.value = { id: "error", message: diagnosticText(error) };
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
        const detail = diagnosticText(error);
        const message = () => editorText("unsaved", { detail: readText(detail) });
        if (props.confirmBeforeClose) {
            failed.value = true;
            notice.value = { id: "unsaved", message };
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
