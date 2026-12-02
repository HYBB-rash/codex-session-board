import { todoEditable } from "../extensions/todo/types.js";
import type { BoardControls } from "./columns";
import { PriorityMenu, PriorityTag } from "./priority";
import { CardProject } from "./shared/card/details";
import { TodoRunPicker } from "./todo-run-picker";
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
    const blocked = card.unavailable || card.runSettings?.issue;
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
            disabled={starting || card.deleting || Boolean(blocked)}
            title={blocked || status}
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

interface TodoCardProps {
    card: TodoPresentation;
    edit(card: TodoPresentation, origin: HTMLElement): void;
    run(card: TodoPresentation): void;
    remove(card: TodoPresentation): void;
    savePriority: BoardControls["savePriority"] | null;
}

function editFromTitle({ card, edit }: TodoCardProps, event: MouseEvent) {
    const button = event.currentTarget as HTMLButtonElement;
    edit(card, button.closest<HTMLElement>(".todo-card") ?? button);
}

export default function TodoCard(props: TodoCardProps) {
    const { card, run, remove, savePriority } = props;
    const editable = todoEditable(card.status);
    const settings = editable && !card.deleting ? card.runSettings : undefined;
    const message = card.offline ? card.unavailable : card.message;
    const hint = settings?.issue ?? settings?.warning;
    return (
        <article
            class={["card board-surface", "todo-card", { offline: card.offline }]}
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
                onClick={(event) => editFromTitle(props, event)}>
                {card.title}
            </button>
            {card.excerpt && <p class="card-note muted-caption todo-preview">{card.excerpt}</p>}
            <div class="card-properties">
                <CardProject project={card.project} />
                <PriorityTag priority={card.priority} />
            </div>
            <div class={["card-footer", settings ? "todo-launch-grid" : "wrap-row"]}>
                {settings && (
                    <TodoRunPicker
                        key={`${settings.key}-model`}
                        settings={settings}
                        field="model"
                    />
                )}
                {settings && (
                    <TodoRunPicker
                        key={`${settings.key}-speed`}
                        settings={settings}
                        field="serviceTier"
                    />
                )}
                <TodoRun card={card} run={() => run(card)} />
                <div class="todo-secondary wrap-row">
                    {card.attachmentCount > 0 && (
                        <span class="todo-attachments">{card.attachmentCount} 个附件</span>
                    )}
                    <TodoDelete card={card} remove={() => remove(card)} />
                    {savePriority && editable && !card.deleting && !card.unavailable && (
                        <PriorityMenu card={card} kind="todo" save={savePriority} />
                    )}
                </div>
            </div>
            {message && <p class="todo-message">{message}</p>}
            {hint && !card.unavailable && (
                <p class="todo-message" role="status">
                    {hint}
                </p>
            )}
        </article>
    );
}
TodoCard.props = ["card", "edit", "run", "remove", "savePriority"];
