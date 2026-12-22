<template>
<dialog
    ref="dialog"
    id="editor"
    aria-labelledby="editor-heading"
    :aria-busy="busy"
    :closedby="busy ? 'none' : 'closerequest'"
    @keydown.esc="busy && $event.preventDefault()"
    @cancel.prevent="cancel"
    @close="closed">
    <form id="edit-form" @submit.prevent="submit('save')">
        <h2 id="editor-heading">{{ active?.fixedState ? "移入待处理" : movable ? "调整工作状态" : "编辑备注" }}</h2>
        <div id="dialog-title" class="dialog-title muted-caption">
            {{ session?.title }}{{ session?.remote ? ` · ${session.hostLabel}` : "" }}
        </div>
        <template v-if="(session?.canRename || awaitingRename) && active?.ports.rename && !active.fixedState">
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
        <p v-if="session?.cloudManaged" class="reason">{{ session.reason || "尚未确认当前执行状态" }} 调整管理状态不会影响实际执行。</p>
        <label v-if="movable && !active?.fixedState" for="state">{{ session?.cloudManaged ? "管理状态" : "状态" }}</label>
        <Selection v-if="movable && !active?.fixedState" id="state" label="状态" placeholder="选择状态"
                   :options="stateOptions" :selected="state || null" :required="true" :disabled="busy" @choose="state = $event" />
        <template v-if="session?.lifecycleManaged && state === 'deferred'">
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
        <div v-if="session?.cloudSource" id="reason" class="reason">{{ session.placementReason || session.reason }}</div>
        <div id="notice" class="notice" role="alert">{{ notice }}</div>
        <div class="dialog-actions">
            <button v-if="failed" type="button" :disabled="busy" @click="submit('refresh')">
                重新核对
            </button>
            <button id="cancel" type="button" :disabled="busy" @click="cancel">取消</button>
            <button id="save" type="submit" class="primary" :disabled="busy">
                {{ movable ? "保存状态" : "保存备注" }}
            </button>
        </div>
    </form>
</dialog>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { errorText } from "../../error-text";
import { isCloudState } from "../../extensions/session-intent.js";
import { type BoardSession, canChooseSessionState, canMoveSession } from "../session";
import { type Choice, Selection } from "../shared/selection";
import { failedEdit, readDraft, writeDraft } from "./drafts";
import { type EditorPorts, stateEdit } from "./edits";

const props = defineProps<{ confirmBeforeClose?: boolean }>();
const dialog = ref<HTMLDialogElement>();
type Edit = {
    visit: symbol;
    card: BoardSession;
    ports: EditorPorts;
    fixedState: "deferred" | undefined;
};
const active = shallowRef<Edit>();
const session = computed(() => active.value?.card);
const states = shallowRef<Record<string, string>>({});
const state = ref("");
const movable = computed(() => !!session.value && canMoveSession(session.value));
const stateOptions = computed((): Choice[] => {
    const card = session.value;
    if (!card || !movable.value) return [];
    const options = Object.entries(states.value).filter(([id]) => isCloudState(id))
        .filter(([id]) => id === card.state || canChooseSessionState(card, id))
        .map(([id, name]) => ({ id, name }));
    if (card.cloudManaged) return [{ id: "auto", name: "自动归列", disabled: !card.cloudExecution }, ...options];
    if (card.state === "deferred") {
        const next = card.automaticState;
        return next ? [ ...options.filter(({ id }) => id === card.state), { id: "auto", name: `取消搁置 · ${states.value[next]}` } ] : [];
    }
    return options;
});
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

async function open(
    card: BoardSession,
    options: Record<string, string>,
    ports: EditorPorts,
    target?: string | { fixedState: "deferred" },
) {
    if (active.value || !dialog.value || !ports.present(card)) return;
    const fixedState = typeof target === "object" ? target.fixedState : undefined;
    active.value = { card, ports, fixedState, visit: Symbol() };
    states.value = options;
    retained = readDraft(card);
    editedNote.value = retained ?? undefined;
    const recovery = failedEdit(card);
    editedDeferReason.value = recovery?.deferReason;
    title.value = recovery?.title ?? card.title;
    const recovered = stateOptions.value.some(({ id }) => id === recovery?.state) ? recovery?.state : undefined;
    state.value = (typeof target === "string" ? target : fixedState) || recovered || editorState(card);
    failed.value = Boolean(recovery);
    notice.value = recovery?.message ?? (retained === null ? "" : "已恢复上次未保存的备注，请核对当前状态后保存。");
    dialog.value.showModal();
    await nextTick();
    const field = state.value === "deferred" ? "#defer-reason" : "#note";
    dialog.value?.querySelector<HTMLTextAreaElement>(field)?.focus();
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
    if (!props.confirmBeforeClose || !card) return;
    const renamed = title.value !== card.title;
    if (!renamed && editedDeferReason.value === undefined && state.value === editorState(card)) return;
    failedEdit(card, {
        state: state.value,
        deferReason: deferReason.value,
        ...(renamed && { title: title.value }),
        message: "已恢复上次未完成的编辑，请核对后保存。",
    });
}

function changeNote(value: string) {
    editedNote.value = value;
    if (session.value) writeDraft(session.value, value);
}

function cancel() {
    if (busy.value || !session.value) return;
    writeDraft(session.value, retained);
    if (props.confirmBeforeClose) failedEdit(session.value, null);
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
    notice.value = "";
    editedNote.value = undefined;
    editedDeferReason.value = undefined;
    retained = null;
    if (edit) edit.ports.closed(edit.card);
}

function reasonForSave() {
    if (!session.value?.lifecycleManaged) return;
    if (!Object.hasOwn(states.value, state.value) && state.value !== "auto") return "";
    return state.value === "deferred" ? deferReason.value.trim() || undefined : undefined;
}

function applyLatest(edit: Edit, latest: BoardSession) {
    if (active.value !== edit) return;
    if (title.value === edit.card.title) title.value = latest.title;
    active.value = { ...edit, card: latest };
    if (!stateOptions.value.some(({ id }) => id === state.value)) state.value = editorState(latest);
    failed.value = false;
    notice.value =
        editedNote.value === undefined
            ? "已读取当前状态和备注，请核对后保存。"
            : "已读取当前状态，备注草稿已保留。请核对后保存。";
}

function editorState(card: BoardSession) {
    return card.state ?? (card.lifecycleManaged || card.cloudSource ? "auto" : "");
}

function acceptRename(edit: Edit, confirmed: string, submitted: string) {
    awaitingRename.value = undefined;
    active.value = { ...edit, card: { ...edit.card, title: confirmed } };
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
    const { card, ports } = edit;
    if (action === "refresh") return refresh(edit);
    if (props.confirmBeforeClose && ports.rename && card.canRename && title.value !== card.title) {
        notice.value = "请先保存标题，或将标题改回原值。";
        return;
    }
    const reason = reasonForSave();
    if (reason !== "") await saveEdit(edit, reason);
}

async function saveEdit(edit: Edit, reason: string | undefined) {
    const { card, ports } = edit;
    const current = () => ports.present(card) && (!props.confirmBeforeClose || active.value?.visit === edit.visit);
    const stateChoice = state.value;
    const content = note.value;
    const target = card.lifecycleManaged ? (stateChoice === "auto" ? null : stateChoice) : undefined;
    const request = stateEdit(card, target, content, reason);
    writeDraft(card, content);
    busy.value = true;
    try {
        const saving = ports.save(card, request);
        if (!props.confirmBeforeClose) dismiss();
        await saving;
        if (!current()) return;
        writeDraft(card, null);
        failedEdit(card, null);
        if (props.confirmBeforeClose) dismiss();
    } catch (error) {
        if (!current()) return;
        const message = `修改未保存，草稿已保留。${errorText(error)}`;
        if (props.confirmBeforeClose) {
            failed.value = true;
            notice.value = message;
        }
        failedEdit(card, { state: stateChoice, deferReason: reason ?? "", message });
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
