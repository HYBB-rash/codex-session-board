<template>
<Teleport :to="layout.unplacedCards">
    <SessionCard
        v-for="session in model.unplaced"
        :key="session.id"
        :session="session"
        :model="model"
        :dependencies="dependencies"
        @click="openFromCard(session, $event)"/>
</Teleport>
<Teleport :to="layout.jump">
    <button v-if="model.todo" type="button" :data-state="todoSortColumn" @click="layout.jumpTo(todoSortColumn)">
        TODO {{ model.todo.cards.length }}
    </button>
    <template v-for="column in model.columns" :key="column.state">
        <span v-if="column.state === model.hiddenColumn" class="state-count" :data-state="column.state">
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
    aria-label="会话状态看板"
    @dragover="dependencies.drag.track"
    @dragleave="dependencies.drag.leaveBoard">
    <section
        v-if="model.todo"
        id="column-todo"
        class="column todo"
        :data-state="todoSortColumn"
        aria-label="TODO">
        <div class="column-heading">
            <h2>TODO</h2>
            <span class="column-count" :aria-label="`${model.todo.cards.length} 条 TODO`">
                {{ model.todo.cards.length }}
            </span>
            <ColumnSort
                :state="todoSortColumn"
                label="TODO"
                :preference="model.todo.preference"
                :disabled="model.busy"
                :can-change="dependencies.canSort"
                :save="dependencies.saveSort"/>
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
                    :save-priority="dependencies.nativeConversation ? dependencies.savePriority : null"
                    :remove="dependencies.deleteTodo"/>
            </TransitionGroup>
        </div>
    </section>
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
        :data-mode="model.legacyMode ? 'legacy' : 'native'"
        @dragover="dependencies.drag.over(column.state, $event)"
        @dragleave="dependencies.drag.leave(column.state, $event)"
        @drop="dependencies.drag.drop(column.state, $event)">
        <div class="column-heading">
            <h2>{{ column.label }}</h2>
            <span
                class="column-count"
                :aria-label="`${column.sessions.length} 条会话`">
                {{ column.sessions.length }}
            </span>
            <ColumnSort
                :state="column.state"
                :label="column.label"
                :preference="column.preference"
                :disabled="model.busy"
                :can-change="dependencies.canSort"
                :save="dependencies.saveSort"/>
        </div>
        <div class="cards">
            <SessionCard
                v-for="session in column.sessions"
                :key="session.id"
                :session="session"
                :model="model"
                :dependencies="dependencies"
                @click="openFromCard(session, $event)"/>
            <div
                v-if="!column.sessions.length"
                class="empty-column">
                {{ model.unread
                    ? "尚未读取会话，可查看连接详情"
                    : "暂无匹配的会话" }}
            </div>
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
import type { BoardSession } from "./session";
import TodoCard from "./todo-card";

const props = defineProps<{
    model: BoardModel;
    dependencies: BoardControls;
    layout: ReturnType<typeof createBoardLayout>;
}>();

const visibleColumns = computed(() =>
    props.model.columns.filter(({ state }) => state !== props.model.hiddenColumn),
);

function openFromCard(session: BoardSession, event: MouseEvent) {
    const { model, dependencies } = props;
    if (model.savingSessionId === session.id || !(event.target instanceof Element)) return;
    const origin = event.currentTarget as HTMLElement;
    const control = event.target.closest(
        "button,a,input,select,textarea,details,[popover],.side-chat-activity",
    );
    const title = control?.matches("button.card-title") === true;
    if (title || !origin.contains(control))
        dependencies.openCard(session, title && event.detail === 0, origin);
}

function createTodo(event: MouseEvent) {
    props.dependencies.createTodo(event.currentTarget as HTMLButtonElement);
}
</script>
