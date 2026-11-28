<template>
<template v-if="unplaced">
    <SessionCard
        v-for="session in model.unplaced"
        :key="session.id"
        :session="session"
        :model="model"
        :dependencies="dependencies"/>
    <div v-if="model.moving?.from === null" class="move-origin">
        移往{{ model.moving.state === null ? "" : model.states[model.moving.state] }} · 等待确认
    </div>
</template>
<section
    v-else
    id="board"
    class="board"
    aria-label="会话状态看板"
    :style="{ '--columns': model.columns.length }"
    @dragover="dependencies.drag.track"
    @dragleave="dependencies.drag.leaveBoard">
    <section
        v-if="model.todo"
        id="column-todo"
        class="column todo"
        data-state="todo"
        aria-label="TODO">
        <div class="column-heading">
            <h2>TODO</h2>
            <span class="column-count" :aria-label="`${model.todo.cards.length} 条 TODO`">
                {{ model.todo.cards.length }}
            </span>
        </div>
        <div class="cards">
            <button
                id="new-todo"
                type="button"
                class="todo-create"
                aria-label="新建 TODO"
                :disabled="Boolean(model.todo.unavailable)"
                :title="model.todo.unavailable"
                @click="createTodo">
                <span class="todo-create-mark" aria-hidden="true">+</span>
                新建 TODO
            </button>
            <p v-if="model.todo.unavailable" class="todo-create-hint">
                {{ model.todo.unavailable }}
            </p>
            <TransitionGroup name="todo-card">
                <TodoCard
                    v-for="card in model.todo.cards"
                    :key="card.key"
                    :card="card"
                    :edit="dependencies.editTodo"
                    :run="dependencies.runTodo"
                    :remove="dependencies.deleteTodo"/>
            </TransitionGroup>
        </div>
    </section>
    <section
        v-for="column in model.columns"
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
        :data-mode="model.legacyMode ? 'legacy' : 'native'"
        @dragover="dependencies.drag.over(column.state, $event)"
        @dragleave="dependencies.drag.leave(column.state, $event)"
        @drop="dependencies.drag.drop(column.state, $event)">
        <div class="column-heading">
            <h2>{{ column.label }}</h2>
            <span
                class="column-count"
                :aria-label="
                    column.sessions.some((session) => session.id === model.moving?.id)
                        ? `${column.sessions.length - 1} 条已确认，1 条待确认`
                        : `${column.sessions.length} 条会话`
                ">
                {{ column.sessions.some((session) => session.id === model.moving?.id)
                    ? `${column.sessions.length - 1} + 1`
                    : String(column.sessions.length) }}
            </span>
            <ColumnSort
                :state="column.state"
                :label="column.label"
                :preference="column.preference"
                :disabled="model.saving || model.creating"
                :can-change="dependencies.canSort"
                :save="dependencies.saveSort"/>
        </div>
        <div class="cards">
            <SessionCard
                v-for="session in column.sessions"
                :key="session.id"
                :session="session"
                :model="model"
                :dependencies="dependencies"/>
            <div v-if="model.moving?.from === column.state" class="move-origin">
                移往{{ model.moving.state === null ? "" : model.states[model.moving.state] }} ·
                等待确认
            </div>
            <div
                v-if="!column.sessions.length && model.moving?.from !== column.state"
                class="empty-column">
                {{ column.unread
                    ? "尚未读取会话，可查看连接详情"
                    : "暂无匹配的会话" }}
            </div>
        </div>
    </section>
</section>
</template>

<script setup lang="ts">
import ColumnSort from "./ColumnSort.vue";
import SessionCard from "./card";
import type { BoardControls, BoardModel } from "./columns";
import TodoCard from "./todo-card";

const props = defineProps<{ model: BoardModel; dependencies: BoardControls; unplaced?: boolean }>();

function createTodo(event: MouseEvent) {
    props.dependencies.createTodo(event.currentTarget as HTMLButtonElement);
}
</script>
