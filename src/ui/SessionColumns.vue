<template>
<Teleport v-for="group in independent" :key="group.target.id" :to="group.target">
    <SessionCard
        v-for="session in group.sessions"
        :key="sessionVisitKey(session)"
        :session="session"
        :model="model"
        :dependencies="dependencies"/>
</Teleport>
<Teleport v-if="!onlyPlain" :to="layout.jump">
    <template v-for="column in model.columns" :key="column.state">
        <span v-if="hidden(column)" class="state-count" :data-state="column.state">
            {{ column.label }} {{ column.sessions.length }}
        </span>
        <button v-else type="button" :data-state="column.state" @click="layout.jumpTo(column.state)">
            {{ column.label }} {{ column.sessions.length }}
        </button>
    </template>
</Teleport>
<section
    id="board"
    class="board"
    :data-only-plain="onlyPlain || undefined"
    aria-label="会话状态看板"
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
        :aria-label="column.label"
        v-on="columnDrag(column.state)">
        <div class="column-heading">
            <h2>{{ column.label }}</h2>
            <span class="column-count" :aria-label="`${column.sessions.length} 条会话`">
                {{ column.sessions.length }}
            </span>
            <ColumnSort
                :state="column.state"
                :label="column.label"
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
                        :aria-expanded="row.expanded" aria-description="进行中"
                        @keydown.enter="$event.repeat && $event.preventDefault()"
                        @click="row.toggle">
                    {{ row.expanded ? "收起" : `展开其余 ${row.remaining} 个` }}
                    <span class="dropdown-arrow" aria-hidden="true"></span>
                </button>
            </template>
        </div>
    </section>
</section>
</template>

<script setup lang="ts">
import { computed } from "vue";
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

const independent = computed(() => [
    { target: props.layout.plain, sessions: props.model.unplaced.filter((row) => !row.cloudSource) },
    { target: props.layout.unplacedCards, sessions: props.model.unplaced.filter((row) => row.cloudSource) },
]);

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
