import { withDirectives } from "vue";
import { cardText } from "../i18n/card";
import { common, stateName } from "../i18n/common";
import { displayDiagnostic } from "../i18n/diagnostics";
import { editorText } from "../i18n/edit";
import { linkText } from "../i18n/link";
import { BoardIcon } from "./browse/icon";
import { CardMenu, type SessionCardActions, type SessionCardProps } from "./card-menu";
import { microphoneKey } from "./edit/board-voice";
import { TitleDraftEditor } from "./edit/TitleDraftEditor";
import {
    type BoardSession,
    canResumeCloud,
    cloudSourceLabels,
    isCurrentBoardSession,
    sessionTitle,
} from "./session";
import { CardNote, CardProject, SideChatFailure, UnreadTurn } from "./shared/card/details";
import SideChatActivity from "./shared/card/SideChatActivity";
import { StickyRecorder } from "./shared/card/StickyRecorder";
import { stickyColor } from "./shared/card/sticky-color";
import { stickyPrompt } from "./shared/card/sticky-prompts";

type CardActions = SessionCardActions["actions"];

function CardNotices({ session, actions }: { session: BoardSession; actions: CardActions }) {
    const messages = Object.entries({
        followUp:
            session.state !== "in_progress" &&
            !session.hasUnreadTurn &&
            session.followUp &&
            (session.cloudSource ? cardText("cloudInput") : cardText("input")),
        archive: actions.archiveMessage,
        readOnly:
            session.state !== "in_progress" &&
            actions.readOnly &&
            !session.canVerifyCloudEdit &&
            cardText("readOnly"),
        project: session.projectIssue && cardText("project"),
    }).filter(([, message]) => message);
    return (
        <>{messages.map(([key, message]) => (
            <div key={key} data-notice={key} class="follow">
                {message}
            </div>
        ))}</>
    );
}

function Pencil() {
    return (
        <svg
            aria-hidden="true"
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linejoin="round">
            <path d="M 4 16 L 16 4 Q 18 2 20 4 Q 22 6 20 8 L 8 20 L 3 21 Z M 14 6 L 18 10" />
        </svg>
    );
}

function StickyNote({ session, dependencies, actions }: SessionCardActions) {
    const editable = session.lifecycleManaged && (!actions.readOnly || session.canVerifyCloudEdit);
    const text = session.deferReason?.trim();
    const label = text ? cardText("editReason") : cardText("addReason");
    const grant =
        editable &&
        !actions.readOnly &&
        !session.canVerifyCloudEdit &&
        dependencies.reason.dictate(session);
    return withDirectives(
        <div class="sticky-paper sticky-strip">
            <button
                class={["sticky-note", { "sticky-empty": !text }]}
                type="button"
                data-action="edit-defer-reason"
                aria-label={cardText("stickyFor", {
                    action: editable ? label : cardText("readSticky"),
                    text: text || sessionTitle(session),
                })}
                aria-haspopup={editable ? "dialog" : undefined}
                title={editable ? label : text || cardText("readSticky")}
                disabled={!editable || !actions.canOpenEditor}
                onClick={() => dependencies.edit(session, "edit-defer-reason")}>
                <span>{text || stickyPrompt(session)}</span>
                {editable && <Pencil />}
            </button>
            {grant && (
                <StickyRecorder
                    key={microphoneKey(session, grant)}
                    session={session}
                    dependencies={dependencies}
                    run={grant.run}
                />
            )}
        </div>,
        [[stickyColor, session]],
    );
}

function EditNote({ session, dependencies, actions }: SessionCardActions) {
    if (actions.readOnly && !session.canVerifyCloudEdit)
        return <CardNote note={session.note ?? ""} />;
    return (
        <button
            type="button"
            class="card-note note-entry"
            data-action="edit-note"
            aria-label={cardText("editNoteFor", { note: session.note ?? "" })}
            title={editorText("editNote")}
            disabled={!actions.canOpenEditor}
            onClick={() => dependencies.edit(session, "edit-note")}>
            <span class="note-preview">{session.note}</span>
        </button>
    );
}

function cardReason(source?: string) {
    return source && displayDiagnostic(source);
}

function sessionExcerpt({ session, model }: SessionCardProps) {
    if (
        model.stale ||
        session.archived ||
        session.canOpen === false ||
        session.presence === "cachedUnknown" ||
        session.catalogCurrent === false
    )
        return;
    if (session.source === "cloud") {
        if (session.cloudSource === "work" && session.state === "review" && !session.readOnly)
            return session.reviewExcerpt?.trim();
        if (
            session.cloudSource === "work" &&
            session.state === "blocked" &&
            session.cloudExecution === "blocked"
        )
            return cardReason(session.reason?.trim());
        return;
    }
    if (session.source !== "codex" || session.manual || session.automaticState !== session.state)
        return;
    if (session.state === "blocked") return cardReason(session.reason?.trim());
    if (session.state === "review" && session.previewTurnId && !session.readOnly)
        return session.reviewExcerpt?.trim();
    return;
}

function Origin({ session, model, dependencies }: SessionCardProps) {
    if (session.state === "in_progress") return null;
    if (model.allProjects && session.projectId) {
        const project = dependencies.project(session);
        const source = model.allSources && session.cloudSource;
        const summary = source
            ? `${project.summary} · ${cloudSourceLabels[source]}`
            : project.summary;
        return <CardProject project={{ ...project, summary }} />;
    }
    if (model.allSources && session.cloudSource && !session.projectId)
        return <span class="project-tag">{cloudSourceLabels[session.cloudSource]}</span>;
    if (model.allHosts && session.remote && !session.projectId && session.hostLabel)
        return <span class="project-tag">{session.hostLabel}</span>;
    return null;
}

function CardStatus(props: SessionCardActions) {
    const { session, actions } = props;
    const excerpt = sessionExcerpt(props);
    const cached = session.catalogCurrent ? cardText("cached") : cardText("history");
    return (
        <>
            {session.state === null && session.placementReason && (
                <div class="placement-reason muted-caption">
                    {displayDiagnostic(session.placementReason)}
                </div>
            )}
            {session.remote && session.presence === "cachedUnknown" && (
                <div class="follow">{cached}</div>
            )}
            {session.state !== "in_progress" && session.note?.trim() && (
                <EditNote {...props} actions={actions} />
            )}
            {excerpt && <div class="card-excerpt">{excerpt}</div>}
            {session.cloudManaged &&
                !session.cloudExecution &&
                session.cloudStatus &&
                session.state !== "in_progress" && (
                    <div class="follow">{displayDiagnostic(session.cloudStatus)}</div>
                )}
            <CardNotices session={session} actions={actions} />
        </>
    );
}

function CardSessionLink({ session, model, dependencies }: SessionCardProps) {
    const { sessionLink } = session;
    if (!dependencies.copySessionLink || !sessionLink) return null;
    const url = "url" in sessionLink && !model.stale ? sessionLink.url : undefined;
    const title = url ? linkText("copy") : linkText("unavailable");
    const tooltip =
        "unavailable" in sessionLink && sessionLink.unavailable === "disconnected"
            ? linkText("offline")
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
                    {linkText("done")}
                </span>
            )}
        </button>
    );
}

function confirmedRunning({ session, model }: SessionCardProps) {
    if (
        session.state !== "in_progress" ||
        model.stale ||
        model.recovering.has(session.id) ||
        session.archived ||
        !isCurrentBoardSession(session)
    )
        return false;
    if (session.source === "cloud") return session.cloudExecution === "in_progress";
    return (
        session.source === "codex" && !session.manual && session.automaticState === "in_progress"
    );
}

function syncRunningRing(event: AnimationEvent) {
    const ring = event.currentTarget;
    if (!(ring instanceof SVGElement)) return;
    for (const animation of ring.getAnimations()) animation.startTime = 0;
}

function RunningTitle({ title }: { title: string }) {
    return (
        <span class="running-title">
            <svg
                class="running-ring"
                aria-hidden="true"
                focusable="false"
                width="14"
                height="14"
                viewBox="0 0 14 14"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                onAnimationstart={syncRunningRing}>
                <path d="M13 7a6 6 0 1 1-6-6" />
            </svg>
            <span class="running-label">{title}</span>
        </span>
    );
}

function SuggestTitle({ session, dependencies, model, actions }: SessionCardActions) {
    const { titles } = dependencies;
    if (!titles?.offered(session) || model.stale || model.recovering.has(session.id)) return null;
    return (
        <button
            type="button"
            class="quiet"
            data-action="suggest-title"
            aria-label={cardText("suggest")}
            title={cardText("suggestHint")}
            disabled={!actions.canOpenEditor}
            onClick={() => void titles.start(session)}>
            <BoardIcon name="wand" />
        </button>
    );
}

function CardTitle(props: SessionCardActions) {
    const { session, model, dependencies, actions } = props;
    const { titles } = dependencies;
    const draft = titles?.draft(session);
    if (draft && titles) return <TitleDraftEditor draft={draft} edits={titles} />;
    const running = confirmedRunning(props);
    const preview = !dependencies.nativeConversation;
    const archiveLabel =
        actions.archiveMessage ??
        cardReason(session.archiveReason) ??
        (actions.spinning
            ? cardText("archiving")
            : actions.canSubmit
              ? common("archive")
              : cardText("wait"));
    return (
        <div class="card-title-row">
            <button
                class={["title card-title", { running }]}
                type="button"
                aria-label={running ? sessionTitle(session) : undefined}
                aria-description={running ? stateName("in_progress") : undefined}
                data-action={preview ? "preview" : "open-conversation"}
                data-side-chat-focus=""
                disabled={model.savingSessionId === session.id}
                title={cardText(preview ? "preview" : "open", { title: sessionTitle(session) })}
                aria-controls={preview ? "reply-reader" : undefined}
                aria-expanded={preview ? model.selectedId === session.id : undefined}>
                {session.state !== "in_progress" && session.hasUnreadTurn && <UnreadTurn />}
                {running ? <RunningTitle title={sessionTitle(session)} /> : sessionTitle(session)}
            </button>
            <div class="card-actions" draggable={true}>
                <SuggestTitle {...props} />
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
                    <span aria-hidden="true">
                        {!actions.spinning && <BoardIcon name="archive" />}
                    </span>
                </button>
                <CardMenu {...props} actions={actions} />
            </div>
        </div>
    );
}

function openFromCard({ session, model, dependencies }: SessionCardProps, event: MouseEvent) {
    if (model.savingSessionId === session.id || !(event.target instanceof Element)) return;
    const origin = event.currentTarget as HTMLElement;
    if (!origin.contains(event.target)) return;
    const control = event.target.closest(
        "button,a,input,select,textarea,details,dialog,[popover],.card-actions,.side-chat-activity,.sticky-paper",
    );
    const title = control?.matches("button.card-title") === true;
    if (title || !origin.contains(control))
        dependencies.openCard(session, title && event.detail === 0, origin);
}

export default function SessionCard(props: SessionCardProps) {
    const { session, dependencies } = props;
    const actions = dependencies.actions(session);
    const editing = dependencies.titles?.draft(session);
    const activity = session.sideChatActivity;
    const showActivity =
        session.state !== "in_progress" || activity?.items.some((item) => item.state !== "running");
    const gestures = {
        onKeydown(event: KeyboardEvent) {
            if (event.target instanceof HTMLButtonElement && event.repeat && event.key === "Enter")
                event.preventDefault();
        },
        onClick: (event: MouseEvent) => !editing && openFromCard(props, event),
        onDragstart: (event: DragEvent) =>
            editing ? event.preventDefault() : dependencies.drag.start(session, event),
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
            aria-label={sessionTitle(session)}
            draggable={actions.canAdjust && !editing}
            {...gestures}>
            {session.state === "deferred" && <StickyNote {...props} actions={actions} />}
            <CardTitle {...props} actions={actions} />
            <CardStatus {...props} actions={actions} />
            <div class="card-properties">
                <Origin session={session} dependencies={dependencies} model={props.model} />
                {session.state !== "in_progress" && canResumeCloud(session) && (
                    <button
                        type="button"
                        class="manual-state"
                        data-action="resume-automatic"
                        title={cardText("resumeHint")}
                        aria-label={cardText("resumeFor", { title: sessionTitle(session) })}
                        disabled={!actions.canAdjust}
                        onClick={() => dependencies.move(session, null)}>
                        {cardText("manual")}
                    </button>
                )}
                {session.hasSideChatError && <SideChatFailure />}
                {activity && showActivity && <SideChatActivity activity={activity} />}
            </div>
            {session.archiveRestorePending && (
                <button
                    type="button"
                    class="row-action"
                    data-action="finish-restore"
                    disabled={props.model.busy || !session.canOpen}
                    onClick={() => dependencies.restorePlacement(session.id)}>
                    {cardText("restore")}
                </button>
            )}
        </article>
    );
}
SessionCard.props = ["session", "model", "dependencies", "timeField"];
