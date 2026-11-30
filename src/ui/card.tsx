import { defineComponent, onBeforeUnmount, onMounted, type PropType, shallowRef } from "vue";
import type { BoardControls, BoardModel } from "./columns";
import type { BoardSession } from "./session";
import { CardNote, CardProject } from "./shared/card/details";
import SideChatActivity from "./shared/card/SideChatActivity";

type CardActions = ReturnType<BoardControls["actions"]>;

function CardNotices({ session, actions }: { session: BoardSession; actions: CardActions }) {
    const titleSync = session.titleSyncError
        ? `状态已保存，标题同步待重试：${session.titleSyncError}`
        : "状态已保存，标题正在同步";
    return (
        <>
            {session.followUp && <div class="follow">有新输入，待复核</div>}
            {actions.archiveMessage && <div class="follow">{actions.archiveMessage}</div>}
            {actions.readOnly && <div class="follow">当前仅供查看</div>}
            {session.observationError && <div class="follow">历史读取失败，保留原状态</div>}
            {session.observationWarning && <div class="follow">{session.observationWarning}</div>}
            {session.projectIssue && <div class="follow">项目归属待确认</div>}
            {session.titleSyncPending && <div class="follow">{titleSync}</div>}
        </>
    );
}

function CardStatus({
    session,
    model,
    actions,
    pending,
}: {
    session: BoardSession;
    model: BoardModel;
    actions: CardActions;
    pending: boolean;
}) {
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
            {pending && <div class="move-label">等待保存确认 · 临时落位</div>}
            {!pending && model.unconfirmed.includes(session.id) && (
                <div class="move-label">上次保存未收到确认，请核对实际位置</div>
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

function CardFooter({
    session,
    dependencies,
    actions,
    locked,
}: {
    session: BoardSession;
    dependencies: BoardControls;
    actions: CardActions;
    locked: boolean;
}) {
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
            </div>
        </div>
    );
}

function CardTitle({
    session,
    model,
    dependencies,
    actions,
    pending,
}: {
    session: BoardSession;
    model: BoardModel;
    dependencies: BoardControls;
    actions: CardActions;
    pending: boolean;
}) {
    const preview = !dependencies.nativeConversation;
    const archiveLabel = actions.spinning ? "正在归档会话" : "归档会话";
    return (
        <div class="card-title-row">
            <button
                class="title card-title"
                type="button"
                data-action={preview ? "preview" : "open-conversation"}
                data-side-chat-focus=""
                disabled={pending}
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
        function setArticle(node: unknown) {
            article.value = node instanceof HTMLElement ? node : undefined;
        }
        function openFromBackground(event: MouseEvent) {
            const { session, model, dependencies } = props;
            if (model.moving?.id === session.id || !(event.target instanceof Element)) return;
            const control = event.target.closest(
                "button,a,input,select,textarea,details,.side-chat-activity",
            );
            if (!control || !article.value?.contains(control))
                dependencies.openCard(session, false, article.value);
        }
        onMounted(() => article.value?.addEventListener("click", openFromBackground));
        onBeforeUnmount(() => article.value?.removeEventListener("click", openFromBackground));
        return () => {
            const { session, model, dependencies } = props;
            const pending = model.moving?.id === session.id;
            const locked = model.saving || model.creating || pending;
            const actions = dependencies.actions(session);
            return (
                <article
                    ref={setArticle}
                    class={[
                        "card",
                        {
                            "move-pending": pending,
                            offline: session.canOpen === false,
                            "drag-source": dependencies.drag.source?.id === session.id,
                        },
                    ]}
                    data-id={session.id}
                    data-side-chat-host=""
                    aria-label={session.title}
                    aria-busy={pending ? "true" : undefined}
                    draggable={actions.canAdjust}
                    onDragstart={(event) => dependencies.drag.start(session, event)}
                    onDragend={dependencies.drag.cancel}>
                    <CardTitle
                        session={session}
                        model={model}
                        dependencies={dependencies}
                        actions={actions}
                        pending={pending}
                    />
                    <div class="card-properties">
                        <CardProject project={dependencies.project(session)} />
                        {session.sideChatActivity && (
                            <SideChatActivity activity={session.sideChatActivity} />
                        )}
                        {session.remote && session.archived && (
                            <span class="card-archive-label">已归档</span>
                        )}
                    </div>
                    <CardStatus
                        session={session}
                        model={model}
                        actions={actions}
                        pending={pending}
                    />
                    <CardFooter
                        session={session}
                        dependencies={dependencies}
                        actions={actions}
                        locked={locked}
                    />
                </article>
            );
        };
    },
});
