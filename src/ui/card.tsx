import { defineComponent, onBeforeUnmount, onMounted, type PropType, shallowRef } from "vue";
import type { BoardControls, BoardModel } from "./columns";
import { PriorityMenu, PriorityTag } from "./priority";
import type { BoardSession } from "./session";
import { CardNote, CardProject } from "./shared/card/details";
import SideChatActivity from "./shared/card/SideChatActivity";

type CardActions = ReturnType<BoardControls["actions"]>;
type SessionCardActions = {
    session: BoardSession;
    model: BoardModel;
    dependencies: BoardControls;
    actions: CardActions;
};

function CardNotices({ session, actions }: { session: BoardSession; actions: CardActions }) {
    const titleSync = session.titleSyncError
        ? `标题同步待重试：${session.titleSyncError}`
        : "标题正在同步";
    const messages = Object.entries({
        followUp: session.followUp && "有新输入，待复核",
        archive: actions.archiveMessage,
        readOnly: actions.readOnly && "当前仅供查看",
        history: session.observationError && "历史读取失败，保留原状态",
        warning: session.observationWarning,
        project: session.projectIssue && "项目归属待确认",
        title: session.titleSyncPending && titleSync,
    }).filter(([, message]) => message);
    return (
        <>{messages.map(([key, message]) => (
            <div key={key} class="follow">
                {message}
            </div>
        ))}</>
    );
}

function CardStatus({ session, actions }: { session: BoardSession; actions: CardActions }) {
    const cached = session.catalogCurrent
        ? "上次目录快照，当前状态待确认"
        : "历史缓存，当前目录未确认此会话";
    return (
        <>
            {session.state === null && session.placementReason && (
                <div class="placement-reason">{session.placementReason}</div>
            )}
            {session.remote && session.presence === "cachedUnknown" && (
                <div class="follow">{cached}</div>
            )}
            {session.note && <CardNote note={session.note} />}
            {session.state === "deferred" &&
                (session.deferReason ? (
                    <CardNote note={`搁置原因：${session.deferReason}`} />
                ) : (
                    <div class="card-note">待补搁置原因</div>
                ))}
            {!session.manual && session.state === "blocked" && (
                <div class="card-note">{session.reason}</div>
            )}
            <CardNotices session={session} actions={actions} />
        </>
    );
}

function CardFooter({ session, model, dependencies, actions }: SessionCardActions) {
    const locked = model.saving || model.creating;
    const adjustTitle = `${session.state === null ? "归列：" : "调整状态或备注："}${session.title}`;
    const updatedAt = dependencies.date(session.updatedAt);
    return (
        <div class="card-footer">
            <time title={`会话更新时间：${updatedAt}`}>{updatedAt}</time>
            <div class="card-actions">
                <button
                    type="button"
                    class="row-action"
                    data-action="adjust"
                    title={adjustTitle}
                    aria-label={adjustTitle}
                    disabled={!actions.canAdjust}
                    onClick={() => dependencies.edit(session.id)}>
                    {session.state === null ? "归列" : "调整"}
                </button>
                {dependencies.canAssign(session) && (
                    <button
                        type="button"
                        class="row-action"
                        data-action="assign-project"
                        disabled={locked}
                        onClick={() => dependencies.assign(session)}>
                        归入项目
                    </button>
                )}
                {session.archiveRestorePending && (
                    <button
                        type="button"
                        class="row-action"
                        disabled={locked || !session.canOpen}
                        onClick={() => dependencies.restorePlacement(session.id)}>
                        完成恢复
                    </button>
                )}
                {dependencies.nativeConversation && session.hostId && session.threadId && (
                    <PriorityMenu
                        card={session}
                        kind="session"
                        hostId={session.hostId}
                        cardId={session.threadId}
                        title={session.title}
                        save={dependencies.savePriority}
                    />
                )}
            </div>
        </div>
    );
}

function CardTitle({ session, model, dependencies, actions }: SessionCardActions) {
    const preview = !dependencies.nativeConversation;
    const archiveLabel = actions.spinning ? "正在归档会话" : "归档会话";
    return (
        <div class="card-title-row">
            <button
                class="title card-title"
                type="button"
                data-action={preview ? "preview" : "open-conversation"}
                data-side-chat-focus=""
                disabled={model.savingSessionId === session.id}
                title={`${preview ? "预览回复" : "打开会话"}：${session.title}`}
                aria-controls={preview ? "reply-reader" : undefined}
                aria-expanded={preview ? model.selectedId === session.id : undefined}
                onClick={(event) =>
                    dependencies.openCard(
                        session,
                        event.detail === 0,
                        event.currentTarget instanceof HTMLElement
                            ? (event.currentTarget.closest<HTMLElement>(".card") ?? undefined)
                            : undefined,
                    )
                }>
                {session.title}
            </button>
            <button
                type="button"
                class={["quiet", "archive-check", { spinning: actions.spinning }]}
                data-action="archive"
                data-side-chat-focus="primary"
                aria-label={archiveLabel}
                aria-busy={actions.spinning}
                title={actions.archiveMessage ?? session.archiveReason ?? archiveLabel}
                disabled={!actions.canSubmit}
                onClick={() => dependencies.archive(session)}>
                <span aria-hidden="true">{actions.spinning ? "" : "✓"}</span>
            </button>
        </div>
    );
}

export default defineComponent({
    props: {
        session: { type: Object as PropType<BoardSession>, required: true },
        model: { type: Object as PropType<BoardModel>, required: true },
        dependencies: { type: Object as PropType<BoardControls>, required: true },
    },
    setup(props) {
        const article = shallowRef<HTMLElement>();
        function openFromBackground(event: MouseEvent) {
            const { session, model, dependencies } = props;
            if (model.savingSessionId === session.id || !(event.target instanceof Element)) return;
            const origin = event.currentTarget as HTMLElement;
            const control = event.target.closest(
                "button,a,input,select,textarea,details,[popover],.side-chat-activity",
            );
            if (!origin.contains(control)) dependencies.openCard(session, false, origin);
        }
        onMounted(() => article.value?.addEventListener("click", openFromBackground));
        onBeforeUnmount(() => article.value?.removeEventListener("click", openFromBackground));

        return () => {
            const { session, dependencies } = props;
            const actions = dependencies.actions(session);
            return (
                <article
                    ref={article}
                    class={[
                        "card",
                        {
                            offline: session.canOpen === false,
                            "drag-source": dependencies.drag.source?.id === session.id,
                        },
                    ]}
                    data-id={session.id}
                    data-side-chat-host=""
                    aria-label={session.title}
                    draggable={actions.canAdjust}
                    onDragstart={(event) => dependencies.drag.start(session, event)}
                    onDragend={dependencies.drag.cancel}>
                    <CardTitle {...props} actions={actions} />
                    <div class="card-properties">
                        <CardProject project={dependencies.project(session)} />
                        <PriorityTag priority={session.priority} />
                        {session.sideChatActivity && (
                            <SideChatActivity activity={session.sideChatActivity} />
                        )}
                        {session.remote && session.archived && (
                            <span class="card-archive-label">已归档</span>
                        )}
                    </div>
                    <CardStatus session={session} actions={actions} />
                    <CardFooter {...props} actions={actions} />
                </article>
            );
        };
    },
});
