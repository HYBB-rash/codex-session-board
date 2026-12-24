<template>
<div class="board-page" ref="page" :lang="getLocale()">
    <Teleport v-if="resultNotice" :to="resultNotice.destination ?? page" :disabled="!resultNotice.destination">
        <ResultBubble :key="resultNotice.key" floating :title="resultNotice.card ? sessionTitle(resultNotice.card) : ''" :message="resultNotice.message"
                      :duration="7000" @dismiss="board?.dismissNotice()" />
    </Teleport>
    <main class="shell">
        <header class="page-header">
            <div id="board-filters">
                <button v-if="board && board.filters.state.project !== 'all'" class="quiet" type="button"
                        id="all-sessions" :title="boardText('back')" :aria-label="boardText('back')"
                        :disabled="board.filters.view.locked" @click="board.filters.showActiveSession">
                    <BoardIcon name="back" />
                </button>
                <h1>
                    <ProjectSwitcher v-if="board" :filters="board.filters" :manage="manageProjects" />
                    <template v-else>{{ common("allSessions") }}</template>
                </h1>
                <GlobalAttention v-if="board" :filters="board.filters" />
            </div>
            <div class="header-actions wrap-row">
                <div id="health" class="health muted-caption" :class="board?.health.view.tone">
                    <button id="health-more" :data-sync-state="syncProgress?.state" type="button" class="quiet" aria-haspopup="dialog"
                            :aria-label="connectionTitle" :title="connectionTitle"
                            aria-controls="health-details" @click="board?.health.openDetails()">
                        <BoardIcon :name="board?.health.view.unavailable ? 'disconnected' : 'connection'" />
                        <span v-if="notice" class="connection-notice" role="status" :data-work-loading="board?.cloudLoading()">{{ notice }}</span>
                    </button>
                </div>
                <button v-if="close && !collapse" type="button" class="quiet" @click="close">
                    {{ boardText("close") }}
                </button>
                <PolishSettings v-if="polishModels && board?.polishScope()" :key="board.polishScope()"
                                :account="board.polishScope()" :models="polishModels" />
                <button id="refresh" class="quiet" type="button" :title="boardText('refresh')" :aria-label="boardText('refresh')"
                        :aria-disabled="board?.refreshing()" @click="board?.requestRefresh()">
                    <BoardIcon name="refresh" />
                </button>
                <button
                    id="plugin-update"
                    class="quiet"
                    type="button"
                    :hidden="!board?.pluginUpdate.view.available"
                    :disabled="board?.pluginUpdate.view.busy"
                    aria-controls="plugin-update-status"
                    @click="board?.pluginUpdate.start()">
                    {{ boardText("update") }}
                </button>
                <span id="archive-history" style="display: contents;">
                    <ArchiveHistory v-if="board" ref="archiveHistory" v-bind="board.archiveHistory" />
                </span>
                <RecentResults v-if="recent" :key="recent.scope" :account="recent" :open-result="openResult" />
                <button
                    v-if="install"
                    id="install-app"
                    class="quiet"
                    type="button"
                    :hidden="!install.available"
                    @click="install.prompt">
                    {{ boardText("install") }}
                </button>
                <span class="action-divider" aria-hidden="true"></span>
                <BoardControls v-if="board" :filters="board.filters" :visibility="entry === 'mcp' ? undefined : board.inProgressHidden" />
                <button
                    id="new-session" class="primary" type="button" :title="boardText('draft')"
                    :disabled="board?.busy()" @click="board?.newTarget.open()">{{ boardText("create") }}</button>
                <button v-if="collapse" id="board-collapse" type="button" class="board-handle" aria-expanded="true"
                        :aria-label="boardText('sidebar')" @click="collapse">‹</button>
            </div>
        </header>
        <div id="plugin-update-status" class="health muted-caption" role="status" :hidden="!board?.pluginUpdate.view.message">
            {{ board?.pluginUpdate.view.message }}
        </div>
        <ActiveFilters v-if="board" :filters="board.filters" :visibility="board.inProgressHidden" />
        <nav class="jump" id="jump" :aria-label="columnText('jump')"></nav>
        <div id="feedback" class="feedback" role="status" aria-live="polite"></div>
        <div id="board-workspace" @focusin="revealBoardControl">
            <EmptyBoard v-if="board" :board="board" />
            <section
                class="board-viewport"
                id="board-viewport"
                :aria-label="columnText('scroll')"></section>
        </div>
        <details class="unplaced" id="unplaced" hidden>
            <summary id="unplaced-summary"></summary>
            <div class="session-index">
                <div id="unplaced-cards" class="cards"></div>
                <div v-for="session in summaries" :key="session.id" class="session-summary">
                    <strong>{{ sessionTitle(session) }}</strong>
                    <span>{{ sessionHost(session) }}</span>
                    <span v-if="session.cloudProject">{{ cloudProjectName(session) }}</span>
                    <button v-if="session.archiveTarget && board" type="button" class="quiet" data-action="archive"
                            :aria-busy="board.summaryArchive.status(session.archiveTarget).progressCode === 'archiving'"
                            :disabled="!board.summaryArchive.status(session.archiveTarget).canSubmit"
                            :title="board.summaryArchive.status(session.archiveTarget).archiveMessage ?? common('archive')"
                            @pointerdown="board.summaryArchive.press(session.archiveTarget)"
                            @click="board.summaryArchive.submit(session.archiveTarget, $event)">
                        {{ board.summaryArchive.status(session.archiveTarget).progress || common("archive") }}
                    </button>
                </div>
            </div>
        </details>
        <div id="reply-preview">
            <ReplyPreview v-if="board" ref="preview" v-bind="board.preview" />
        </div>
        <details ref="help" class="board-help">
            <summary><BoardIcon name="help" />{{ boardText("help") }}</summary>
            <dl id="foot">
                <div class="in_progress">
                    <dt>{{ stateName("in_progress") }}</dt>
                    <dd>{{ entry === "mcp" ? boardText("working") : boardText("hide") }}</dd>
                </div>
                <div class="review">
                    <dt>{{ stateName("review") }}</dt>
                    <dd v-if="conversation">{{ boardText("review") }}</dd>
                    <dd v-else>{{ boardText("inspect") }}</dd>
                </div>
                <div class="deferred">
                    <dt>{{ stateName("deferred") }}</dt>
                    <dd>{{ boardText("defer") }}</dd>
                </div>
                <div class="blocked">
                    <dt>{{ stateName("blocked") }}</dt>
                    <dd>{{ boardText("block") }}</dd>
                </div>
            </dl>
            <button id="connection-help" class="quiet" type="button" aria-haspopup="dialog" @click="recovery?.showModal()">
                {{ boardText("connection") }}
            </button>
        </details>
    </main>
    <div id="project-manager-slot">
        <ProjectManager v-if="board" ref="projectManager" :ports="board.projects" />
    </div>
    <div v-if="entry !== 'mcp'" id="session-link-status" role="status" aria-live="polite"></div>
    <dialog v-if="entry !== 'mcp'" id="session-link-copy"
            aria-labelledby="session-link-title" aria-describedby="session-link-help">
        <h2 id="session-link-title">{{ linkText("failed") }}</h2>
        <p id="session-link-help">{{ linkText("help") }}</p>
        <textarea :aria-label="linkText('label')" readonly rows="2"></textarea>
        <form method="dialog" class="dialog-actions">
            <button type="submit">{{ common("close") }}</button>
        </form>
    </dialog>
    <dialog id="health-details" aria-labelledby="health-details-title">
        <h2 id="health-details-title" tabindex="-1">{{ conversation ? connectionText("sync") : connectionText("details") }}</h2>
        <div id="health-body">
            <template v-for="part in healthSections" :key="part">
                <section v-if="part === 'codex'" aria-label="Codex">
                    <div class="connection-heading">
                        <h3>Codex</h3>
                        <button
                            id="ssh-settings"
                            class="quiet"
                            type="button"
                            :hidden="!board?.sshSettings.available()"
                            @click="closeDialog($event); board?.sshSettings.open()">
                            {{ connectionText("settings") }}
                        </button>
                    </div>
                    <p id="health-summary" role="status">{{ board?.health.view.message }}</p>
                    <div id="health-detail-list"></div>
                </section>
                <section v-else-if="showWork" aria-label="ChatGPT Work">
                    <div class="connection-heading">
                        <h3>ChatGPT Work</h3>
                        <button v-if="conversation && board?.cloudWorkspace.enabled()" type="button" class="quiet"
                                :data-sync-action="syncAction.mode" :title="syncAction.title" :aria-disabled="board.cloudWorkspace.syncPending()"
                                @keydown.enter="guardRepeat" @click="board.cloudWorkspace.syncHistory(syncAction.mode)">
                            {{ syncAction.label }}
                        </button>
                    </div>
                    <div v-if="board?.cloudLoading()" class="muted-caption" role="status">{{ emptyText("work") }}</div>
                    <details v-else-if="board?.cloudIssues()?.length" class="work-issues muted-caption">
                        <summary>{{ connectionText("partial") }}</summary>
                        <p v-for="(issue, i) in board.cloudIssues()" :key="i">{{ displayDiagnostic(issue) }}</p>
                    </details>
                    <div v-if="syncProgress && syncProgress.state !== 'read'" id="cloud-sync-status" class="muted-caption" role="status">
                        {{ connectionText("progress", { count: syncProgress.count, message: displayDiagnostic(syncProgress.message) }) }}
                        <button v-if="syncProgress.state === 'paused' && board?.cloudWorkspace.enabled()" type="button" class="row-action"
                                :disabled="board.cloudWorkspace.syncPending()" @keydown.enter="guardRepeat"
                                @click="board.cloudWorkspace.syncHistory('start')">{{ connectionText("restart") }}</button>
                    </div>
                    <label v-if="conversation && board?.cloudWorkspace.enabled() !== undefined">
                        <input id="cloud-workspace" type="checkbox"
                               :checked="board?.cloudWorkspace.enabled()"
                               :disabled="board?.busy() || board?.cloudWorkspace.pending()"
                               @change="board?.cloudWorkspace.toggle($event)">
                        {{ connectionText("manage") }}
                    </label>
                    <details v-if="conversation && (board?.cloudWorkspace.enabled() || syncProgress)" id="sync-scope" class="muted-caption">
                        <summary>
                            <template v-if="syncProgress?.state === 'read'">{{ connectionText("last", { count: syncProgress.count }) }}</template>
                            <template v-else>{{ connectionText("scope") }}</template>
                        </summary>
                        <p v-if="syncProgress?.state === 'read'">{{ displayDiagnostic(syncProgress.message) }}</p>
                        <p>{{ connectionText("content") }}</p>
                        <p>{{ connectionText("local") }}</p>
                    </details>
                    <p v-if="board?.cloudWorkspace.error()" class="notice" role="alert">
                        {{ board.cloudWorkspace.error() }}
                    </p>
                </section>
            </template>
        </div>
        <p v-if="board?.health.view.error" class="notice connection-error" role="alert">{{ board.health.view.error }}</p>
        <div class="dialog-actions">
            <button id="health-help" type="button" class="quiet" @click="recovery?.showModal()">{{ boardText("connection") }}</button>
            <button id="health-close" type="button" @click="closeDialog">{{ common("close") }}</button>
            <button id="health-recheck" type="button" :aria-disabled="board?.health.view.checking"
                    @keydown.enter="guardRepeat" @click="board?.health.recheck()">{{ board?.health.view.checking ? connectionText("checking") : connectionText("again") }}</button>
        </div>
    </dialog>
    <SessionEditor ref="editor" :confirm-before-close="!!conversation" />
    <dialog
        id="project-assignment" aria-labelledby="assignment-title"
        @cancel="board?.assignment.guardCancel($event)"
        @keydown.esc.capture="board?.assignment.guardCancel($event)"
        @close="board?.assignment.closed()">
        <form id="assignment-form" @submit.prevent="board?.assignment.submit()">
            <h2 id="assignment-title">{{ targetText("assign") }}</h2>
            <p id="assignment-thread" class="dialog-title muted-caption">{{ board?.assignment.view.thread() }}</p>
            <template v-if="board?.assignment.view.active">
                <label for="assignment-project">{{ targetText("to") }}</label>
                <Selection id="assignment-project" :label="targetText('target')" :placeholder="targetText('place')" :options="board.assignment.view.options"
                           :selected="board.assignment.view.project" :search="projectSearch()" :required="true"
                           :disabled="board.assignment.saving()" @choose="board.assignment.choose($event)" />
            </template>
            <p class="reason">
                {{ targetText("check") }}
            </p>
            <div id="assignment-error" class="notice" role="alert">{{ board?.assignment.view.unavailable ? targetText("refresh") : "" }}</div>
            <div class="dialog-actions">
                <button
                    type="button" id="assignment-cancel" :disabled="board?.assignment.saving()"
                    @click="!board?.assignment.saving() && closeDialog($event)">{{ common("cancel") }}</button>
                <button
                    type="submit" id="assignment-save" class="primary" :disabled="board?.assignment.saving()">
                    {{ targetText("confirm") }}
                </button>
            </div>
        </form>
    </dialog>
    <dialog id="new-target" aria-labelledby="new-target-title" @close="board?.newTarget.closed()">
        <form id="new-target-form" @submit.prevent="board?.newTarget.submit()">
            <h2 id="new-target-title">{{ targetText("location") }}</h2>
            <template v-if="board?.newTarget.view.active">
                <template v-if="board.newTarget.view.cloudEnabled">
                    <label for="new-source">{{ targetText("type") }}</label>
                    <Selection id="new-source" :label="targetText('type')" :options="newSessionSources" :selected="board.newTarget.view.mode"
                               @choose="board.newTarget.selectMode($event)" />
                </template>
                <template v-if="board.newTarget.view.mode === 'codex'">
                    <label for="new-host">{{ common("host") }}</label>
                    <Selection id="new-host" :label="common('host')" :options="board.newTarget.view.hosts" :selected="board.newTarget.view.host"
                               :required="true" :disabled="board.newTarget.view.hostLocked" @choose="board.newTarget.selectHost($event)" />
                </template>
                <label for="new-project">{{ targetText("openIn") }}</label>
                <Selection id="new-project" :label="common('project')" :options="board.newTarget.view.projects" :selected="board.newTarget.view.project"
                           :required="true" :search="projectSearch()" @choose="board.newTarget.selectProject($event)" />
            </template>
            <p id="new-target-hint" class="reason">{{ board && board.newTarget.view.hint() }}</p>
            <div class="dialog-actions">
                <button type="button" id="new-target-cancel" @click="closeDialog">{{ common("cancel") }}</button><button
                    id="new-target-open" type="submit" class="primary" :disabled="!board?.newTarget.view.available">{{ targetText("open") }}</button>
            </div>
        </form>
    </dialog>
    <dialog id="draft-recovery" aria-labelledby="draft-recovery-title" @close="board?.dialogClosed()">
        <h2 id="draft-recovery-title">{{ targetText("review") }}</h2>
        <p id="draft-message" class="reason">{{ board && readText(board.newTarget.recovery.message) }}</p>
        <p class="reason">
            {{ targetText("retryHelp") }}
        </p>
        <div class="dialog-actions">
            <button type="button" id="draft-later" @click="closeDialog">{{ targetText("later") }}</button><button
                type="button" id="draft-retry" @click="board?.newTarget.resume(false)">{{ targetText("retry") }}</button><button
                type="button" id="draft-restart" :disabled="board?.newTarget.recovery.restarting"
                @click="board?.newTarget.resume(true)">{{ targetText("restart") }}</button>
        </div>
    </dialog>
    <dialog id="connection-recovery" ref="recovery" aria-labelledby="connection-recovery-title">
        <h2 id="connection-recovery-title">{{ connectionText("stale") }}</h2>
        <p>{{ connectionText("first") }}</p>
        <dl>
            <dt>{{ connectionText("remote") }}</dt>
            <dd>{{ connectionText("verify") }}</dd>
            <template v-if="conversation && showWork">
                <dt>ChatGPT Work</dt>
                <dd>{{ board?.cloudWorkspace.enabled() ? connectionText("history") : connectionText("account") }}</dd>
            </template>
            <dt>{{ connectionText("thisDevice") }}</dt>
            <dd>{{ connectionText("restartHelp") }}</dd>
        </dl>
        <p v-if="board?.health.view.error" class="notice" role="alert">{{ board.health.view.error }}</p>
        <div class="dialog-actions">
            <button id="connection-close" type="button" @click="closeDialog">{{ common("close") }}</button>
            <button
                id="connection-recheck"
                class="primary"
                type="button"
                :aria-disabled="board?.health.view.checking"
                @keydown.enter="guardRepeat"
                @click="board?.health.recheck({ recovery })">
                {{ board?.health.view.checking ? connectionText("pending") : connectionText("recheck") }}
            </button>
        </div>
    </dialog>
</div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from "vue";
import { boardText } from "../i18n/board";
import { emptyText } from "../i18n/browse";
import { columnText } from "../i18n/columns";
import { common, stateName } from "../i18n/common";
import { connectionText } from "../i18n/connection";
import { getLocale, readText } from "../i18n/core";
import { displayDiagnostic } from "../i18n/diagnostics";
import { linkText } from "../i18n/link";
import { targetText } from "../i18n/target";
import ArchiveHistory from "./archive/ArchiveHistory.vue";
import RecentResults from "./archive/RecentResults.vue";
import ResultBubble from "./archive/ResultBubble.vue";
import type { RecentResult } from "./archive/recent-results";
import { ActiveFilters, BoardControls } from "./browse/board-controls";
import { EmptyBoard } from "./browse/empty";
import { BoardIcon } from "./browse/icon";
import { projectSearch } from "./browse/project-choices";
import { GlobalAttention, ProjectSwitcher } from "./browse/project-switcher";
import { type BoardRequest, type BoardSnapshot, startBoardPage } from "./controller";
import { PolishSettings } from "./edit/PolishSettings";
import SessionEditor from "./edit/SessionEditor.vue";
import type { BoardPageOptions } from "./mount";
import ReplyPreview from "./preview/ReplyPreview.vue";
import ProjectManager from "./projects/ProjectManager.vue";
import { cloudProjectName, cloudSourceLabels, sessionHost, sessionTitle } from "./session";
import { Selection } from "./shared/selection";

interface BoardPageProps extends BoardPageOptions {
    request: BoardRequest;
    replaceAccount(snapshot: BoardSnapshot): void;
    snapshot?: BoardSnapshot;
}

const newSessionSources = [
    { id: "codex", name: "Codex" },
    { id: "work", name: cloudSourceLabels.work },
] as const;

const props = defineProps<BoardPageProps>();
const page = useTemplateRef("page");
const editor = useTemplateRef("editor");
const preview = useTemplateRef("preview");
const projectManager = useTemplateRef("projectManager");
const recovery = useTemplateRef<HTMLDialogElement>("recovery");
const help = useTemplateRef<HTMLDetailsElement>("help");

function revealBoardControl() {
    if (!help.value?.open) return;
    const guide = help.value.querySelector("dl");
    if (guide && getComputedStyle(guide).position === "absolute") help.value.open = false;
}

const board = shallowRef<ReturnType<typeof startBoardPage>>();
const archiveHistory = useTemplateRef("archiveHistory");
const syncProgress = computed(() => props.conversation ? board.value?.cloudWorkspace.progress() : undefined);
const notice = computed(() => {
    const current = board.value;
    if (!current) return connectionText("read");
    const progress = syncProgress.value;
    const workIssue = current.cloudIssues()?.length ? connectionText("workPartial") : "";
    const sync = progress && progress.state !== "read"
        ? progress.state === "running" ? connectionText("running") : connectionText("paused")
        : "";
    const activity = sync || (current.cloudLoading() ? connectionText("loading") : "");
    return [current.health.view.notice, workIssue, activity].filter(Boolean).join(" · ");
});
const syncAction = computed(() => {
    const state = syncProgress.value?.state;
    if (state === "running") return { label: connectionText("stop"), mode: "stop" } as const;
    if (state === "paused") return { label: connectionText("resume"), mode: "resume" } as const;
    return {
        label: connectionText("start"),
        mode: "start",
        title: connectionText("purpose"),
    } as const;
});
function guardRepeat(event: KeyboardEvent) {
    if (event.repeat) event.preventDefault();
}
const healthSections = computed(() => board.value?.health.view.workFirst ? ["work", "codex"] : ["codex", "work"]);
const showWork = computed(() => {
    const current = board.value;
    return current && ((props.conversation && current.cloudWorkspace.enabled() !== undefined) ||
        current.cloudLoading() || current.cloudIssues()?.length || current.cloudWorkspace.progress());
});
const connectionTitle = computed(() => [props.conversation ? connectionText("sync") : connectionText("details"), notice.value].filter(Boolean).join(" · "));
function manageProjects() {
    projectManager.value?.open();
}
const resultNotice = computed(() => {
    const current = board.value?.currentNotice();
    return current && { ...current, destination: props.floatingResults?.() };
});
const recent = computed(() => board.value?.recent());
const summaries = computed(() => board.value?.filters.view.summaries ?? []);

async function openResult(result: RecentResult) {
    if (!recent.value?.entries.value.includes(result)) return;
    const { id } = result.target;
    if (result.kind === "archived") {
        await archiveHistory.value?.showSession(result.target);
    } else if (!(await board.value?.locateResult(id))) {
        if (result.kind === "restore-rejected") await archiveHistory.value?.showSession(result.target);
        else board.value?.announce(() => boardText("missing"), true);
    }
}

function closeDialog(event: MouseEvent) {
    (event.currentTarget as HTMLButtonElement).closest("dialog")?.close();
}

onMounted(() => {
    if (!page.value || !editor.value) throw new Error(boardText("unmounted"));
    board.value = startBoardPage(
        page.value,
        editor.value.open,
        () => preview.value,
        props.request,
        props.replaceAccount,
        props.snapshot,
        props.conversation,
        props.entry,
        props.desktopResults,
        props.filterMemory,
        props.changes,
        props.dictation,
        props,
    );
    if (props.visible) watch(props.visible, board.value.setVisible, { immediate: true, flush: "sync" });
});
onBeforeUnmount(() => {
    props.conversation?.close();
    board.value?.unmount();
});
</script>

<style scoped>
.page-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 0 0 16px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--line);
}
h1 {
    min-width: 0;
    font-size: 20px;
    font-weight: 600;
    margin: 0;
}
.jump {
    flex: none;
}
@container (min-width: 1060px) {
    .jump:not(:has(.state-count)) {
        display: none;
    }
}
@container (max-width: 740px) {
    .page-header {
        flex-direction: column;
        align-items: stretch;
    }
}
</style>
