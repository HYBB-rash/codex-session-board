import type { BoardControls, BoardModel } from "./columns";
import { PriorityField } from "./priority";
import { type BoardSession, canMoveSession, cloudSourceLabels } from "./session";
import { CardNote, CardProject, SideChatFailure, UnreadTurn } from "./shared/card/details";
import SideChatActivity from "./shared/card/SideChatActivity";
import { cardSortTime, type TimeField, timeLabels, validTime } from "./sorting";

type CardActions = ReturnType<BoardControls["actions"]>;
interface SessionCardProps {
    session: BoardSession;
    model: BoardModel;
    dependencies: BoardControls;
    timeField?: TimeField;
}
type SessionCardActions = SessionCardProps & { actions: CardActions };

function CardNotices({ session, actions }: { session: BoardSession; actions: CardActions }) {
    const messages = Object.entries({
        followUp:
            !session.hasUnreadTurn &&
            session.followUp &&
            (session.cloudSource ? "有新输入，待复核" : "有新输入"),
        archive: actions.archiveMessage,
        readOnly: actions.readOnly && !session.canVerifyCloudEdit && "当前仅供查看",
        project: session.projectIssue && "项目归属待确认",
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
                <div class="placement-reason muted-caption">{session.placementReason}</div>
            )}
            {session.remote && session.presence === "cachedUnknown" && (
                <div class="follow">{cached}</div>
            )}
            {session.cloudManaged && (session.cloudStatus || !session.cloudExecution) && (
                <div class="muted-caption">{session.cloudStatus ?? "执行状态未确认"}</div>
            )}
            {session.cloudManaged && !session.cloudStatus && session.manual && session.reason && (
                <div class="muted-caption">{session.reason}</div>
            )}
            {session.note && <CardNote note={session.note} />}
            {session.state === "deferred" &&
                (session.deferReason ? (
                    <CardNote note={`搁置原因：${session.deferReason}`} />
                ) : (
                    <div class="card-note muted-caption">待补搁置原因</div>
                ))}
            {!session.cloudStatus &&
                session.reason &&
                session.state === "blocked" &&
                !session.manual && <div class="card-note muted-caption">{session.reason}</div>}
            <CardNotices session={session} actions={actions} />
        </>
    );
}

function CardFooter({
    session,
    model,
    dependencies,
    actions,
    timeField = "created_at",
}: SessionCardActions) {
    const adjust =
        session.cloudSource || session.cloudManaged
            ? session.state === null && !session.lifecycleManaged
                ? "归列"
                : "调整"
            : canMoveSession(session)
              ? "调整"
              : "备注";
    const adjustTitle = `${adjust === "调整" ? "调整状态或备注" : adjust}：${session.title}`;
    const value = cardSortTime(session, timeField);
    const date = validTime(value) ? dependencies.date(value) : "无时间";
    return (
        <div class="card-footer wrap-row">
            <time title={`${timeLabels[timeField]}：${date}`}>{date}</time>
            <div class="card-actions">
                <button
                    type="button"
                    class="row-action"
                    data-action="adjust"
                    title={adjustTitle}
                    aria-label={adjustTitle}
                    disabled={!actions.canOpenEditor}
                    onClick={() => dependencies.edit(session.id)}>
                    {adjust}
                </button>
                {dependencies.canAssign(session) && (
                    <button
                        type="button"
                        class="row-action"
                        data-action="assign-project"
                        disabled={model.busy}
                        onClick={() => dependencies.assign(session)}>
                        归入项目
                    </button>
                )}
                {session.archiveRestorePending && (
                    <button
                        type="button"
                        class="row-action"
                        disabled={model.busy || !session.canOpen}
                        onClick={() => dependencies.restorePlacement(session.id)}>
                        完成恢复
                    </button>
                )}
            </div>
        </div>
    );
}

function CardSessionLink({ session, model, dependencies }: SessionCardProps) {
    const { sessionLink } = session;
    if (!dependencies.copySessionLink || !sessionLink) return null;
    const url = "url" in sessionLink && !model.sessionLinksStale ? sessionLink.url : undefined;
    const title = url ? "复制会话链接" : "会话暂不可打开";
    const tooltip =
        "unavailable" in sessionLink && sessionLink.unavailable === "disconnected"
            ? "远程主机已断线"
            : title;
    return (
        <button
            type="button"
            class="quiet session-link-icon"
            data-action="copy-session-link"
            aria-label={tooltip}
            title={tooltip}
            disabled={!url}
            draggable={true}
            onClick={() => dependencies.copySessionLink?.(session.id)}>
            <span class="session-link-chain" aria-hidden="true"></span>
            {url && dependencies.sessionLinkCopied?.(session.id, url) && (
                <span class="session-link-feedback" aria-hidden="true">
                    已复制
                </span>
            )}
        </button>
    );
}

function CardTitle({ session, model, dependencies, actions }: SessionCardActions) {
    const preview = !dependencies.nativeConversation;
    const archiveLabel =
        actions.archiveMessage ??
        session.archiveReason ??
        (actions.spinning
            ? "正在归档会话"
            : actions.canSubmit
              ? "归档会话"
              : "请等待当前操作完成或刷新会话");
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
                aria-expanded={preview ? model.selectedId === session.id : undefined}>
                {session.hasUnreadTurn && <UnreadTurn />}
                {session.title}
            </button>
            <CardSessionLink session={session} model={model} dependencies={dependencies} />
            <button
                type="button"
                class={["quiet", "archive-check", { spinning: actions.spinning }]}
                data-action="archive"
                data-side-chat-focus="primary"
                aria-label={archiveLabel}
                aria-busy={actions.spinning}
                title={archiveLabel}
                disabled={!actions.canSubmit}
                onPointerdown={() => dependencies.pressArchive(session)}
                onClick={(event) => dependencies.archive(session, event)}>
                <span aria-hidden="true">{actions.spinning ? "" : "✓"}</span>
            </button>
        </div>
    );
}

function openFromCard({ session, model, dependencies }: SessionCardProps, event: MouseEvent) {
    if (model.savingSessionId === session.id || !(event.target instanceof Element)) return;
    const origin = event.currentTarget as HTMLElement;
    const control = event.target.closest(
        "button,a,input,select,textarea,details,[popover],.side-chat-activity",
    );
    const title = control?.matches("button.card-title") === true;
    if (title || !origin.contains(control))
        dependencies.openCard(session, title && event.detail === 0, origin);
}

export default function SessionCard(props: SessionCardProps) {
    const { session, dependencies } = props;
    const actions = dependencies.actions(session);
    const gestures = {
        onClick: (event: MouseEvent) => openFromCard(props, event),
        onDragstart: (event: DragEvent) => dependencies.drag.start(session, event),
        onDragend: dependencies.drag.cancel,
    };
    return (
        <article
            class={[
                "card board-surface",
                {
                    offline: session.canOpen === false,
                    "drag-source": dependencies.drag.source?.id === session.id,
                },
            ]}
            data-id={session.id}
            data-side-chat-host=""
            aria-label={session.title}
            draggable={actions.canAdjust}
            {...gestures}>
            <CardTitle {...props} actions={actions} />
            <div class="card-properties">
                {session.cloudSource && (
                    <span class="project-tag">{cloudSourceLabels[session.cloudSource]}</span>
                )}
                <CardProject project={dependencies.project(session)} />
                <PriorityField
                    card={session}
                    save={dependencies.nativeConversation ? dependencies.savePriority : null}
                />
                {session.hasSideChatError && <SideChatFailure />}
                {session.sideChatActivity && (
                    <SideChatActivity activity={session.sideChatActivity} />
                )}
            </div>
            <CardStatus session={session} actions={actions} />
            <CardFooter {...props} actions={actions} />
        </article>
    );
}
SessionCard.props = ["session", "model", "dependencies", "timeField"];
