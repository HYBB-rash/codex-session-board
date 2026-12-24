<template>
<Teleport :to="layout.unplacedCards">
    <SessionCard
        v-for="session in model.unplaced"
        :key="sessionVisitKey(session)"
        :session="session"
        :model="model"
        :dependencies="dependencies"/>
</Teleport>
<Teleport v-if="!onlyPlain" :to="layout.jump">
    <template v-for="column in model.columns" :key="column.state">
        <span v-if="hidden(column)" class="state-count" :data-count="column.sessions.length" :data-state="column.state">
            {{ stateName(column.state) }} {{ formatNumber(column.sessions.length) }}
        </span>
        <button v-else type="button" :data-count="column.sessions.length" :data-state="column.state" @click="layout.jumpTo(column.state)">
            {{ stateName(column.state) }} {{ formatNumber(column.sessions.length) }}
        </button>
    </template>
</Teleport>
<section
    id="board"
    class="board"
    :data-only-plain="onlyPlain || undefined"
    :aria-label="columnText('board')"
    @dragover="dependencies.drag.track"
    @dragleave="dependencies.drag.leaveBoard">
    <section
        v-for="column in visibleColumns"
        :id="`column-${column.state}`"
        :key="column.state"
        :class="[
            'column',
            column.state,
            {
                'drag-active': dependencies.drag.source,
                'drop-target': dependencies.drag.target === column.state,
            },
        ]"
        :data-state="column.state"
        :aria-label="stateName(column.state)"
        v-on="columnDrag(column.state)">
        <div class="column-heading">
            <h2>{{ stateName(column.state) }}</h2>
            <span class="column-count" :aria-label="common('count', {count: column.sessions.length})">
                {{ formatNumber(column.sessions.length) }}
            </span>
            <ColumnSort
                :state="column.state"
                :label="stateName(column.state)"
                :preference="column.preference"
                :effective-field="column.effectiveField"
                :recent-reply-sort="column.recentReplySort"
                :disabled="model.busy"
                :can-change="dependencies.canSort"
                :save="dependencies.saveSort"/>
        </div>
        <div class="cards">
            <template v-for="row in rows(column)" :key="'id' in row ? sessionVisitKey(row) : 'fold'">
                <SessionCard
                    v-if="'id' in row"
                    :session="row"
                    :time-field="column.effectiveField"
                    :model="model"
                    :dependencies="dependencies"/>
                <button v-else type="button" class="quiet running-fold"
                        :class="{ single: row.remaining === 1 }"
                        :aria-expanded="row.expanded" :aria-description="stateName('in_progress')" :data-remaining="row.remaining"
                        @keydown.enter="$event.repeat && $event.preventDefault()"
                        @click="row.toggle">
                    {{ row.expanded ? columnText("collapse") : columnText("expand", {count: row.remaining}) }}
                    <span class="dropdown-arrow" aria-hidden="true"></span>
                </button>
            </template>
        </div>
    </section>
</section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { columnText } from "../i18n/columns";
import { common, stateName } from "../i18n/common";
import { formatNumber } from "../i18n/core";
import ColumnSort from "./ColumnSort.vue";
import SessionCard from "./card";
import type { BoardControls, BoardModel } from "./columns";
import type { createBoardLayout } from "./layout";
import { sessionVisitKey } from "./session";

const props = defineProps<{
    model: BoardModel;
    dependencies: BoardControls;
    layout: ReturnType<typeof createBoardLayout>;
}>();

const onlyPlain = computed(() => props.model.unplaced.length > 0 &&
    props.model.unplaced.every((row) => !row.cloudSource) &&
    props.model.columns.every((column) => !column.sessions.length));
type Column = BoardModel["columns"][number];
const hidden = (column: Column) => column.state === props.model.hiddenColumn;
const visibleColumns = computed(() => onlyPlain.value ? [] : props.model.columns.filter((column) => !hidden(column)));

function rows({ state, sessions }: Column) {
    const fold = props.model.runningFold;
    if (state !== "in_progress" || !fold) return sessions;
    const first = sessions.slice(0, -fold.remaining);
    return fold.expanded ? [...first, fold, ...sessions.slice(first.length)] : [...first, fold];
}

function columnDrag(state: string) {
    const { drag } = props.dependencies;
    return {
        dragover: (event: DragEvent) => drag.over(state, event),
        dragleave: (event: DragEvent) => drag.leave(state, event),
        drop: (event: DragEvent) => drag.drop(state, event),
    };
}
</script>
