import { defineComponent, type PropType } from "vue";
import { todoEditable } from "../extensions/todo/types.js";
import type { BoardControls } from "./columns";
import { PriorityMenu, PriorityTag } from "./priority";
import { CardProject } from "./shared/card/details";
import type { TodoPresentation } from "./todos";

const statuses = {
    draft: "运行",
    starting: "启动中",
    checking: "待核对",
    placing: "已启动，等待归列",
    retry: "重试运行",
};

function TodoRun({ card, run }: { card: TodoPresentation; run(): void }) {
    const status = statuses[card.status];
    const starting = card.status === "starting";
    if (!starting && !todoEditable(card.status))
        return (
            <span class="todo-status" role="status">
                {status}
            </span>
        );
    return (
        <button
            type="button"
            class="todo-run"
            data-action="todo-run"
            disabled={starting || card.deleting || Boolean(card.unavailable)}
            title={card.unavailable || status}
            aria-label={starting ? status : `${status} ${card.title}`}
            onClick={run}>
            <span class={starting ? "todo-spinner" : "todo-play"} aria-hidden="true">
                {starting ? "" : "▶"}
            </span>
            {status}
        </button>
    );
}

function TodoDelete({ card, remove }: { card: TodoPresentation; remove(): void }) {
    if (!card.deleting && !todoEditable(card.status)) return null;
    return (
        <button
            type="button"
            class="todo-delete"
            data-action="todo-delete"
            disabled={card.deleting || Boolean(card.unavailable)}
            title={card.unavailable || "删除 TODO"}
            aria-label={`${card.deleting ? "正在删除" : "删除"} ${card.title}`}
            onClick={remove}>
            {card.deleting && <span class="todo-spinner" aria-hidden="true" />}
            {card.deleting ? "删除中" : "删除"}
        </button>
    );
}

export default defineComponent({
    props: {
        card: { type: Object as PropType<TodoPresentation>, required: true },
        edit: {
            type: Function as PropType<(card: TodoPresentation, origin: HTMLElement) => void>,
            required: true,
        },
        run: { type: Function as PropType<(card: TodoPresentation) => void>, required: true },
        remove: { type: Function as PropType<(card: TodoPresentation) => void>, required: true },
        savePriority: {
            type: Function as PropType<BoardControls["savePriority"] | null>,
            required: true,
        },
    },
    setup(props) {
        function edit(event: MouseEvent) {
            const button = event.currentTarget as HTMLButtonElement;
            const origin = button.closest<HTMLElement>(".todo-card") ?? button;
            props.edit(props.card, origin);
        }

        return () => {
            const { card } = props;
            const editable = todoEditable(card.status);
            const message = card.offline ? card.unavailable : card.message;
            return (
                <article
                    class={["card", "todo-card", { offline: card.offline }]}
                    data-id={card.key}
                    data-todo-id={card.id}
                    data-todo-host={card.hostId}
                    data-todo-status={card.status}
                    aria-label={card.title}
                    aria-busy={card.status === "starting" || card.deleting}>
                    <button
                        type="button"
                        class="card-title title"
                        data-action="todo-edit"
                        title={card.unavailable || "编辑 TODO"}
                        disabled={!editable || card.deleting || Boolean(card.unavailable)}
                        onClick={edit}>
                        {card.title}
                    </button>
                    {card.excerpt && <p class="card-note todo-preview">{card.excerpt}</p>}
                    <div class="card-properties">
                        <CardProject project={card.project} />
                        <PriorityTag priority={card.priority} />
                    </div>
                    <div class="card-footer">
                        {card.attachmentCount > 0 && (
                            <span class="todo-attachments">{card.attachmentCount} 个附件</span>
                        )}
                        <TodoRun card={card} run={() => props.run(card)} />
                        <TodoDelete card={card} remove={() => props.remove(card)} />
                        {props.savePriority && editable && !card.deleting && !card.unavailable && (
                            <PriorityMenu
                                card={card}
                                kind="todo"
                                hostId={card.hostId}
                                cardId={card.id}
                                title={card.title}
                                save={props.savePriority}
                            />
                        )}
                    </div>
                    {message && <p class="todo-message">{message}</p>}
                </article>
            );
        };
    },
});
