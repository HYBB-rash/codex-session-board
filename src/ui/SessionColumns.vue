<template>
<Teleport :to="layout.unplacedCards">
    <SessionCard
        v-for="session in model.unplaced"
        :key="session.id"
        :session="session"
        :model="model"
        :dependencies="dependencies"/>
</Teleport>
<Teleport :to="layout.jump">
    <template v-for="column in columns" :key="column.state">
        <span v-if="hidden(column)" class="state-count" :data-state="column.state">
            {{ column.label }} {{ column.count }}
        </span>
        <button v-else type="button" :data-state="column.state" @click="layout.jumpTo(column.state)">
            {{ column.label }} {{ column.count }}
        </button>
    </template>
</Teleport>
<section
    id="board"
    class="board"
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
                'drag-active': !column.todo && dependencies.drag.source,
                'drop-target': !column.todo && dependencies.drag.target === column.state,
            },
        ]"
        :data-state="column.state"
        :aria-label="column.label"
        :data-mode="column.todo ? undefined : model.legacyMode ? 'legacy' : 'native'"
        v-on="column.todo ? {} : columnDrag(column.state)">
        <div class="column-heading">
            <h2>{{ column.label }}</h2>
            <span class="column-count" :aria-label="`${column.count} 条${column.todo ? ' TODO' : '会话'}`">
                {{ column.count }}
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
            <template v-if="column.todo">
                <button
                    id="new-todo"
                    type="button"
                    class="todo-create"
                    aria-label="新建 TODO"
                    :disabled="Boolean(column.todo.unavailable)"
                    :title="column.todo.unavailable"
                    @click="createTodo">
                    <span class="todo-create-mark" aria-hidden="true">+</span>
                    新建 TODO
                </button>
                <p v-if="column.todo.unavailable" class="todo-create-hint">
                    {{ column.todo.unavailable }}
                </p>
                <button
                    v-for="draft in column.todo.recovery"
                    :key="draft.key"
                    type="button"
                    class="todo-create"
                    @click="restoreTodo(draft, $event)">
                    恢复草稿 · {{ draft.title }}
                </button>
                <TodoCard
                    v-for="card in column.todo.cards"
                    :key="card.key"
                    :card="card"
                    :edit="dependencies.editTodo"
                    :run="dependencies.runTodo"
                    :save-priority="dependencies.nativeConversation ? dependencies.savePriority : null"
                    :remove="dependencies.deleteTodo"/>
            </template>
            <template v-else>
                <TodoCard
                    v-for="card in column.running"
                    :key="card.key"
                    :card="card"
                    :edit="dependencies.editTodo"
                    :run="dependencies.runTodo"
                    :save-priority="null"
                    :remove="dependencies.deleteTodo"/>
                <SessionCard
                    v-for="session in column.sessions"
                    :key="session.id"
                    :session="session"
                    :time-field="column.effectiveField"
                    :model="model"
                    :dependencies="dependencies"/>
                <div v-if="!column.count" class="empty-column">
                    {{ model.unread ? "尚未读取会话，可查看连接详情" : "暂无匹配的会话" }}
                </div>
            </template>
        </div>
    </section>
</section>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { todoSortColumn } from "../extensions/column-sort.js";
import ColumnSort from "./ColumnSort.vue";
import SessionCard from "./card";
import type { BoardControls, BoardModel } from "./columns";
import type { createBoardLayout } from "./layout";
import TodoCard from "./todo-card";
import type { TodoColumnModel } from "./todos";

const props = defineProps<{
    model: BoardModel;
    dependencies: BoardControls;
    layout: ReturnType<typeof createBoardLayout>;
}>();

const columns = computed(() => {
    const { todo, columns } = props.model;
    const sessions = columns.map((column) => {
        const running = column.state === "in_progress" ? todo?.running ?? [] : [];
        return { ...column, running, count: column.sessions.length + running.length, todo: undefined };
    });
    if (!todo) return sessions;
    return [
        { state: todoSortColumn, label: "TODO", count: todo.cards.length, preference: todo.preference, effectiveField: undefined, recentReplySort: false, todo },
        ...sessions,
    ];
});
type Column = (typeof columns.value)[number];
const hidden = (column: Column) => !column.todo && column.state === props.model.hiddenColumn;
const visibleColumns = computed(() => columns.value.filter((column) => !hidden(column)));

function columnDrag(state: string) {
    const { drag } = props.dependencies;
    return {
        dragover: (event: DragEvent) => drag.over(state, event),
        dragleave: (event: DragEvent) => drag.leave(state, event),
        drop: (event: DragEvent) => drag.drop(state, event),
    };
}

function createTodo(event: MouseEvent) {
    props.dependencies.createTodo(event.currentTarget as HTMLButtonElement);
}

function restoreTodo(draft: TodoColumnModel["recovery"][number], event: MouseEvent) {
    draft.restore(event.currentTarget as HTMLButtonElement);
}
</script>
