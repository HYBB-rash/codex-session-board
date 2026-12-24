<template>
<button
    ref="trigger" id="recent-results-open" title="近期结果" type="button" class="quiet"
    popovertarget="recent-results-list" :aria-expanded="expanded"
    :aria-label="unread ? `近期结果，${unread} 条未读` : '近期结果'">
    <BoardIcon name="recent" />
    <span v-if="unread" class="recent-count" aria-hidden="true">{{ unread }}</span>
</button>
<section
    ref="panel" id="recent-results-list" class="board-surface recent-surface" popover="auto"
    aria-labelledby="recent-results-title" @beforetoggle="toggled">
    <header class="recent-heading">
        <h2 id="recent-results-title">近期结果</h2>
        <button type="button" class="quiet" popovertarget="recent-results-list" popovertargetaction="hide">关闭</button>
    </header>
    <p v-if="!account.entries.value.length" class="muted-caption">暂无操作结果。</p>
    <ul v-else class="recent-rows">
        <li v-for="result in account.entries.value" :key="result.key" class="recent-row">
            <strong>{{ resultLabel(result.kind) }}</strong>
            <p>{{ result.target.title }}</p>
            <p class="muted-caption">{{ result.target.hostLabel || "本机" }} · {{ sessionDate(result.time) }}</p>
            <p v-if="'message' in result" class="recent-reason">{{ resultReason(result) }}</p>
            <button type="button" class="row-action" @click="follow(result)">{{ actionLabel(result) }}</button>
        </li>
    </ul>
</section>
<span class="recent-announcement" role="status" aria-atomic="true">{{ announcement }}</span>
<ResultBubble v-if="bubble" :key="bubble.key" :heading="resultLabel(bubble.kind)" :title="bubble.target.title"
              :message="'message' in bubble ? bubble.message : ''" :duration="bubble.kind === 'archived' || bubble.kind === 'restored' ? 7000 : 0"
              @dismiss="dismiss">
    <button type="button" class="row-action" @click="follow(bubble)">{{ actionLabel(bubble) }}</button>
</ResultBubble>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import { resultLabel } from "../../i18n/archive";
import { BoardIcon } from "../browse/icon";
import { sessionDate } from "../session";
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
    return result
        ? [resultLabel(result.kind), result.target.title, resultReason(result)]
            .filter(Boolean).join("。")
        : "";
});

function actionLabel(result: RecentResult) {
    if (result.kind === "archived") return "查看归档条目";
    if (result.kind === "restore-rejected") return "查看会话";
    return result.kind === "restore-partial" ? "定位卡片以完成恢复" : "定位会话卡片";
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
