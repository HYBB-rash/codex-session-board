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

function actionNames(run: boolean, busy: boolean, label: string, title: string) {
    if (run) return { name: busy ? label : `${label} ${title}`, hint: label, text: label };
    const verb = busy ? "正在删除" : label;
    return { name: `${verb} ${title}`, hint: "删除 TODO", text: busy ? "删除中" : label };
}

interface TodoActionProps {
    card: TodoPresentation;
    action: "todo-run" | "todo-delete";
    invoke(card: TodoPresentation): void;
}

function TodoAction({ card, action, invoke }: TodoActionProps) {
    const { status, deleting, unavailable, title } = card;
    const run = action === "todo-run";
    const busy = run ? status === "starting" : deleting;
    const label = run ? statuses[status] : "删除";
    if (!busy && !todoEditable(status))
        return run ? (
            <span class="todo-status" role="status">
                {label}
            </span>
        ) : null;
    const blocked = unavailable || (run ? card.runSettings?.issue : null);
    const { name, hint, text } = actionNames(run, busy, label, title);
    return (
        <button
            type="button"
            class={action}
            data-action={action}
            disabled={busy || deleting || Boolean(blocked)}
            title={blocked || hint}
            aria-label={name}
            onClick={() => invoke(card)}>
            {(run || busy) && (
                <span class={busy ? "todo-spinner" : "todo-play"} aria-hidden="true">
                    {busy ? "" : "▶"}
                </span>
            )}
            {text}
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
    const canEdit = editable && !card.deleting && !card.unavailable;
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
