import { defineComponent, onMounted, ref } from "vue";
import { BoardIcon } from "./browse/icon";
import type { BoardControls, BoardModel } from "./columns";
import { type BoardSession, canResumeCloud, cloudSourceLabels } from "./session";
import { type Command, CommandMenu } from "./shared/command-menu";
import { cardSortTime, type TimeField, timeLabels, validTime } from "./sorting";

export interface SessionCardProps {
    session: BoardSession;
    model: BoardModel;
    dependencies: BoardControls;
    timeField?: TimeField | undefined;
}
export type SessionCardActions = SessionCardProps & {
    actions: ReturnType<BoardControls["actions"]>;
};

interface CardCommand extends Command {
    run(): void;
}

function commands({ session, actions, dependencies, model }: SessionCardActions, info: () => void) {
    const entries: CardCommand[] = [];
    if (!actions.readOnly || session.canVerifyCloudEdit) {
        if (session.state === "deferred" && session.lifecycleManaged)
            entries.push({
                id: "edit-defer-reason",
                name: session.deferReason?.trim() ? "编辑便签" : "写便签",
                disabled: !actions.canOpenEditor,
                run: () => dependencies.edit(session, "edit-defer-reason"),
            });
        entries.push({
            id: "edit-note",
            name: session.note?.trim() ? "编辑备注" : "添加备注",
            disabled: !actions.canOpenEditor,
            run: () => dependencies.edit(session, "edit-note"),
        });
    }
    if (session.canRename)
        entries.push({
            id: "rename",
            name: "修改会话标题",
            disabled: !actions.canOpenEditor,
            run: () => dependencies.edit(session, "rename"),
        });
    if (session.state === "in_progress" && canResumeCloud(session))
        entries.push({
            id: "resume-automatic",
            name: "恢复自动归列",
            disabled: !actions.canAdjust,
            run: () => dependencies.move(session, null),
        });
    if (dependencies.canAssign(session))
        entries.push({
            id: "assign-project",
            name: "归入项目",
            disabled: model.busy,
            run: () => dependencies.assign(session),
        });
    entries.push({ id: "session-info", name: "会话信息", run: info });
    return entries;
}

const SessionInfo = defineComponent(
    (props: Omit<SessionCardProps, "model"> & { onDismiss(): void }) => {
        const dialog = ref<HTMLDialogElement>();
        onMounted(() => dialog.value?.showModal());
        function dismiss() {
            if (!dialog.value) return;
            dialog.value.close();
            props.onDismiss();
        }
        return () => {
            const { session, dependencies, timeField = "created_at" } = props;
            const project = dependencies.project(session);
            const fields: TimeField[] = ["created_at", "updated_at", "recent_reply_at"];
            const source = session.cloudSource ? cloudSourceLabels[session.cloudSource] : "Codex";
            return (
                <dialog
                    ref={dialog}
                    class="session-info"
                    aria-label="会话信息"
                    onCancel={(event) => {
                        event.preventDefault();
                        dismiss();
                    }}
                    onClose={dismiss}>
                    <h2>{session.title}</h2>
                    <p>
                        {source}
                        {!session.remote &&
                            session.hostLabel &&
                            session.hostLabel !== source &&
                            ` · ${session.hostLabel}`}
                    </p>
                    <p>{project.info.join("\n")}</p>
                    {session.cloudManaged && <p>{session.cloudStatus ?? "执行状态未确认"}</p>}
                    {session.codexStatus && <p>{session.codexStatus}</p>}
                    {fields.map((field) => {
                        const value = cardSortTime(session, field);
                        if (!validTime(value)) return null;
                        const date = dependencies.date(value);
                        return (
                            <div key={field}>
                                {timeLabels[field]}　
                                <time datetime={new Date(value * 1000).toISOString()}>{date}</time>
                                {field === timeField && session.state && " · 当前排序"}
                            </div>
                        );
                    })}
                    {session.note?.trim() && <p>备注　{session.note}</p>}
                    <div class="dialog-actions">
                        <button type="button" onClick={dismiss}>
                            关闭
                        </button>
                    </div>
                </dialog>
            );
        };
    },
    { props: ["session", "dependencies", "timeField", "onDismiss"] },
);

export const CardMenu = defineComponent(
    (props: SessionCardActions) => {
        const showing = ref(false);
        return () => (
            <>
                <CommandMenu
                    class="quiet card-more"
                    data-action="card-more"
                    label={`更多操作：${props.session.title}`}
                    disabled={false}
                    commands={commands(props, () => {
                        showing.value = true;
                    })}
                    onExecute={(item) => item.run()}>
                    <BoardIcon name="more" />
                </CommandMenu>
                {showing.value && (
                    <SessionInfo
                        session={props.session}
                        dependencies={props.dependencies}
                        timeField={props.timeField}
                        onDismiss={() => {
                            showing.value = false;
                        }}
                    />
                )}
            </>
        );
    },
    { props: ["session", "model", "dependencies", "timeField", "actions"] },
);
