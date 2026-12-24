import { defineComponent, onMounted, ref } from "vue";
import { columnText } from "../i18n/columns";
import { stateName } from "../i18n/common";
import { BoardIcon } from "./browse/icon";
import type { BoardControls, BoardModel } from "./columns";
import {
    type BoardSession,
    canChooseSessionState,
    canResumeCloud,
    cloudSourceLabels,
    sessionHost,
    sessionTitle,
} from "./session";
import { type Command, CommandMenu } from "./shared/command-menu";
import { cardSortTime, type TimeField, validTime } from "./sorting";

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

function placementCommands(props: SessionCardActions) {
    const { session, actions, dependencies, model } = props;
    const entries: CardCommand[] = [];
    if (!actions.canAdjust || model.stale) return entries;
    const valid = () =>
        dependencies.currentMove(session) &&
        dependencies.actions(session).canAdjust &&
        session.cloudExecution === props.session.cloudExecution &&
        !dependencies.editorOpen() &&
        !dependencies.drag.source;
    for (const { state } of model.columns) {
        if (session.state === state || !canChooseSessionState(session, state)) continue;
        const move = {
            id: `move-${state}`,
            name:
                !session.cloudManaged && session.state === "deferred"
                    ? columnText("reverse")
                    : columnText("move", { state: stateName(state) }),
            valid,
            run: () => dependencies.move(session, state),
        };
        if (state === "deferred") entries.unshift(move);
        else entries.push(move);
    }
    if (canResumeCloud(session))
        entries.push({
            id: "resume-automatic",
            name: "恢复自动归列",
            valid,
            run: () => dependencies.move(session, null),
        });
    return entries;
}

function commands(props: SessionCardActions, info: () => void) {
    const { session, actions, dependencies, model } = props;
    const entries = placementCommands(props);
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
                    <h2>{sessionTitle(session)}</h2>
                    <p>
                        {source}
                        {!session.remote &&
                            !session.cloudSource &&
                            session.hostLabel &&
                            ` · ${sessionHost(session)}`}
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
                                {columnText(field)}　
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
                    label={`更多操作：${sessionTitle(props.session)}`}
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
