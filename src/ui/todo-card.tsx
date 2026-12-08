import { todoEditable } from "../extensions/todo/types.js";
import type { BoardControls } from "./columns";
import { PriorityField } from "./priority";
import { CardProject } from "./shared/card/details";
import { runFields, TodoRunPicker } from "./todo-run-picker";
import type { TodoPresentation } from "./todos";

const statuses = {
    draft: "运行",
    starting: "启动中",
    checking: "待核对",
    placing: "已启动，等待归列",
    retry: "重试运行",
};

interface TodoActionProps {
    card: TodoPresentation;
    action: "todo-run" | "todo-delete";
    invoke(card: TodoPresentation): void;
}

function TodoAction({ card, action, invoke }: TodoActionProps) {
    const { status, saving, unavailable, title } = card;
    const run = action === "todo-run";
    const busy = run && status === "starting";
    const label = run ? statuses[status] : "删除";
    if (!busy && !todoEditable(status))
        return run ? (
            <span class="todo-status" role="status">
                {label}
            </span>
        ) : null;
    const issue = run ? card.runSettings?.issue : undefined;
    const blocked = unavailable || issue;
    return (
        <button
            type="button"
            class={action}
            data-action={action}
            disabled={busy || saving || Boolean(blocked)}
            title={blocked || label}
            aria-label={busy ? label : `${label} ${title}`}
            onClick={() => invoke(card)}>
            {run && (
                <span class={busy ? "todo-spinner" : "todo-play"} aria-hidden="true">
                    {busy ? "" : "▶"}
                </span>
            )}
            {label}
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
    const canEdit = editable && !card.saving && !card.unavailable;
    const settings = card.runSettings;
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
            aria-busy={card.status === "starting"}>
            <button
                type="button"
                class="card-title title"
                data-action="todo-edit"
                title={card.unavailable || "编辑 TODO"}
                disabled={!canEdit}
                onClick={(event) => editFromTitle(props, event)}>
                {card.title}
            </button>
            {card.excerpt && <p class="card-note muted-caption todo-preview">{card.excerpt}</p>}
            <div class="card-properties">
                <CardProject project={card.project} />
                <PriorityField card={card} kind="todo" save={canEdit ? savePriority : null} />
            </div>
            <div class={["card-footer", settings ? "todo-launch-grid" : "wrap-row"]}>
                {settings &&
                    runFields.map((picker) => (
                        <TodoRunPicker
                            key={`${settings.key}-${picker.action}`}
                            settings={settings}
                            picker={picker}
                        />
                    ))}
                <TodoAction card={card} action="todo-run" invoke={run} />
                <div class="todo-secondary wrap-row">
                    {card.attachmentCount > 0 && (
                        <span class="todo-attachments">{card.attachmentCount} 个附件</span>
                    )}
                    <TodoAction card={card} action="todo-delete" invoke={remove} />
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
