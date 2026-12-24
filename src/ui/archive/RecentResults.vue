<template>
<button
    ref="trigger" id="recent-results-open" :title="archiveText('recent')" type="button" class="quiet"
    popovertarget="recent-results-list" :aria-expanded="expanded"
    :aria-label="unread ? archiveText('unread', { count: unread }) : archiveText('recent')">
    <BoardIcon name="recent" />
    <span v-if="unread" class="recent-count" aria-hidden="true">{{ formatNumber(unread) }}</span>
</button>
<section
    ref="panel" id="recent-results-list" class="board-surface recent-surface" popover="auto"
    aria-labelledby="recent-results-title" @beforetoggle="toggled">
    <header class="recent-heading">
        <h2 id="recent-results-title">{{ archiveText("recent") }}</h2>
        <button type="button" class="quiet" popovertarget="recent-results-list" popovertargetaction="hide">{{ common("close") }}</button>
    </header>
    <p v-if="!account.entries.value.length" class="muted-caption">{{ archiveText("noResults") }}</p>
    <ul v-else class="recent-rows">
        <li v-for="result in account.entries.value" :key="result.key" :data-result-kind="result.kind" class="recent-row">
            <strong>{{ resultLabel(result.kind) }}</strong>
            <p>{{ sessionTitle(result.target) }}</p>
            <p class="muted-caption">{{ sessionHost(result.target) }} · {{ sessionDate(result.time) }}</p>
            <p v-if="'message' in result" class="recent-reason">{{ resultReason(result) }}</p>
            <button type="button" class="row-action" @click="follow(result)">{{ actionLabel(result) }}</button>
        </li>
    </ul>
</section>
<span class="recent-announcement" role="status" aria-atomic="true">{{ announcement }}</span>
<ResultBubble v-if="bubble" :key="bubble.key" :data-result-kind="bubble.kind" :heading="resultLabel(bubble.kind)" :title="sessionTitle(bubble.target)"
              :message="'message' in bubble ? bubble.message : ''" :duration="bubble.kind === 'archived' || bubble.kind === 'restored' ? 7000 : 0"
              @dismiss="dismiss">
    <button type="button" class="row-action" @click="follow(bubble)">{{ actionLabel(bubble) }}</button>
</ResultBubble>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import { archiveText, resultLabel } from "../../i18n/archive";
import { common } from "../../i18n/common";
import { formatNumber } from "../../i18n/core";
import { BoardIcon } from "../browse/icon";
import { sessionDate, sessionHost, sessionTitle } from "../session";
import ResultBubble from "./ResultBubble.vue";
import { type AccountResults, type RecentResult, resultReason } from "./recent-results";

const { account, openResult } = defineProps<{
    account: AccountResults;
    openResult(result: RecentResult): void;
}>();
const trigger = useTemplateRef("trigger");
const panel = useTemplateRef("panel");
const expanded = ref(false);
const unread = computed(() => account.entries.value.filter((item) => item.unread).length);
const bubble = computed(() => account.entries.value.find((item) => item.key === account.bubble.value));
const announcement = computed(() => {
    const result = bubble.value;
    if (!result) return "";
    const label = resultLabel(result.kind);
    const title = sessionTitle(result.target);
    const reason = resultReason(result);
    return reason
        ? archiveText("announceReason", { label, title, reason })
        : archiveText("announce", { label, title });
});

function actionLabel(result: RecentResult) {
    if (result.kind === "archived") return archiveText("viewArchive");
    if (result.kind === "restore-rejected") return archiveText("viewSession");
    return archiveText(result.kind === "restore-partial" ? "finishRestore" : "locate");
}

function dismiss(focused = false) {
    if (focused) trigger.value?.focus();
    account.bubble.value = undefined;
}

watch(() => account.entries.value, () => {
    if (expanded.value && unread.value) account.markRead();
});

function toggled(event: ToggleEvent) {
    expanded.value = event.newState === "open";
    if (!expanded.value) return;
    dismiss();
    account.markRead();
}

function follow(result: RecentResult) {
    panel.value?.hidePopover();
    dismiss();
    openResult(result);
}
</script>
