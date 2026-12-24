import { defineComponent, nextTick, ref, shallowRef, watch } from "vue";
import type { Dictate } from "../../../extensions/desktop/sticky-dictation";
import { formatNumber } from "../../../i18n/core";
import { voiceIssue, voiceText } from "../../../i18n/edit-voice";
import type { BoardControls } from "../../columns";
import { reasonDraft, reasonDraftNotice } from "../../edit/drafts";
import { useVoiceSession, type VoiceNotice, type VoicePhase } from "../../edit/voice-session";
import { type BoardSession, sessionTitle } from "../../session";
import { StickyMic } from "./StickyMic";

interface RecorderProps {
    session: BoardSession;
    dependencies: BoardControls;
    run: Dictate;
}

function Wave({ levels, elapsed }: { levels: number[]; elapsed: number }) {
    const seconds = formatNumber(elapsed % 60).padStart(2, formatNumber(0));
    const clock = `${formatNumber(Math.floor(elapsed / 60))}:${seconds}`;
    return (
        <>
            <span
                class="voice-state voice-recording"
                role="status"
                aria-label={voiceText("recording")}>
                <span aria-hidden="true">{clock}</span>
            </span>
            <span class="sticky-wave" aria-hidden="true">
                {levels.map((level, index) => (
                    <i key={index} style={{ height: `${3 + Math.round(level * 24)}px` }} />
                ))}
            </span>
        </>
    );
}

function Progress({ phase, preview }: { phase: VoicePhase; preview: string }) {
    if (phase === "polishing")
        return (
            <span class="sticky-polishing" role="status">
                {voiceText("polishing")}
                <span>{preview}</span>
            </span>
        );
    return (
        <span role="status">{voiceText(phase === "starting" ? "preparing" : "processing")}</span>
    );
}

function useCardSpeech(props: RecorderProps) {
    const { session, dependencies, run } = props;
    const { reason } = dependencies;
    const notice = ref<VoiceNotice>();
    const levels = shallowRef<number[]>([]);
    function available() {
        if (!dependencies.currentMove(session) || dependencies.editorOpen()) return;
        return reason.dictate(session)?.run === run ? run : undefined;
    }
    const preview = ref("");
    const { polish } = reason;
    const voice = useVoiceSession(
        available,
        notice,
        polish && ((text, signal) => polish(session, text, session.deferReason ?? "", signal)),
    );

    function retainFailedDraft(text: string) {
        if (!dependencies.currentMove(session)) return;
        const draft = reasonDraft(session);
        if (draft === undefined || draft === text) reasonDraft(session, text, "saveFailed");
    }

    async function commit(part: string, stoppedByUser: boolean) {
        if (reasonDraft(session) !== undefined) return;
        const text = [session.deferReason?.trimEnd(), part.trim()].filter(Boolean).join("\n");
        if (!stoppedByUser || text.length > 2000) {
            reasonDraft(session, text, text.length > 2000 ? "oversized" : "automatic");
            return;
        }
        try {
            await reason.save(session, text);
        } catch {
            retainFailedDraft(text);
        }
    }
    function start(event: MouseEvent) {
        event.stopPropagation();
        if (
            !event.isTrusted ||
            dependencies.drag.source ||
            !dependencies.actions(session).canOpenEditor
        )
            return;
        const draft = reasonDraft(session);
        if (draft !== undefined) {
            reasonDraft(session, draft, "unsaved");
            return;
        }
        notice.value = undefined;
        levels.value = Array(29).fill(0);
        void voice.start(event, {
            level: (value) => {
                levels.value = [...levels.value.slice(1), value];
            },
            preview(text) {
                preview.value = text;
            },
            commit,
            closed() {
                preview.value = "";
                levels.value = [];
            },
        });
    }
    return { ...voice, start, notice, levels, preview };
}

export const StickyRecorder = defineComponent(
    (props: RecorderProps) => {
        const { phase, elapsed, levels, start, stop, skip, cancel, notice, preview } =
            useCardSpeech(props);
        const mic = ref<HTMLButtonElement>();
        const area = ref<HTMLElement>();
        watch(notice, (message, _, cleanup) => {
            if (!message) return;
            const timer = window.setTimeout(() => {
                notice.value = undefined;
            }, 6500);
            cleanup(() => window.clearTimeout(timer));
        });
        watch(area, (element, _, cleanup) => {
            if (!element) return;
            const controller = new AbortController();
            const options = { capture: true, signal: controller.signal };
            const leave = (event: Event) => {
                const path = event.composedPath();
                if (!event.isTrusted || path.includes(element)) return;
                if (
                    event.type === "click" ||
                    path.some(
                        (node) =>
                            node instanceof Element && node.matches(":focus-visible, dialog[open]"),
                    )
                )
                    cancel();
            };
            window.addEventListener("click", leave, options);
            window.addEventListener("focusin", leave, options);
            cleanup(() => controller.abort());
        });
        watch(phase, async (current, previous) => {
            const restore = area.value?.matches(":focus-within");
            await nextTick();
            if (
                current &&
                (!previous || (restore && (current === "transcribing" || current === "polishing")))
            )
                area.value?.focus({ preventScroll: true });
            if (!current && restore) mic.value?.focus({ preventScroll: true });
        });
        function keydown(event: KeyboardEvent) {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            event.preventDefault();
            cancel();
        }
        function trusted(action: () => void) {
            return (event: MouseEvent) => {
                event.stopPropagation();
                if (event.isTrusted) action();
            };
        }
        return () => {
            const recording = phase.value === "recording";
            if (phase.value)
                return (
                    <fieldset
                        ref={area}
                        class="sticky-recorder"
                        data-voice-phase={phase.value}
                        aria-label={voiceText("heading")}
                        data-codex-escape-boundary=""
                        tabindex={-1}
                        onKeydown={keydown}>
                        {recording ? (
                            <Wave elapsed={elapsed.value} levels={levels.value} />
                        ) : (
                            <Progress phase={phase.value} preview={preview.value} />
                        )}
                        <button
                            type="button"
                            class="sticky-cancel"
                            aria-label={voiceText("cancel")}
                            title={voiceText("cancel")}
                            onClick={(event) => {
                                event.stopPropagation();
                                cancel();
                            }}>
                            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
                                <path
                                    d="M4 4l8 8M4 12l8-8"
                                    fill="none"
                                    stroke="currentColor"
                                    stroke-width="1.7"
                                    stroke-linecap="round"
                                />
                            </svg>
                        </button>
                        {phase.value === "polishing" && (
                            <button
                                type="button"
                                class="voice-skip"
                                aria-label={voiceText("skipLabel")}
                                onClick={trusted(skip)}>
                                {voiceText("skip")}
                            </button>
                        )}
                        {recording && (
                            <button
                                type="button"
                                class="sticky-stop"
                                aria-label={voiceText("stopSave")}
                                title={voiceText("stopSave")}
                                onClick={trusted(stop)}
                            />
                        )}
                    </fieldset>
                );
            const feedback = notice.value ?? reasonDraftNotice(props.session);
            return (
                <>
                    <button
                        ref={mic}
                        type="button"
                        class="sticky-mic"
                        data-action="dictate-defer-reason"
                        aria-label={voiceText("dictate", { title: sessionTitle(props.session) })}
                        title={voiceText("saveHint")}
                        disabled={!props.dependencies.actions(props.session).canOpenEditor}
                        onClick={start}>
                        <StickyMic />
                    </button>
                    {feedback && (
                        <div
                            class="sticky-feedback"
                            role="alert"
                            data-voice-issue={typeof feedback === "string" ? feedback : undefined}>
                            {typeof feedback === "string" ? voiceIssue(feedback) : feedback()}
                        </div>
                    )}
                </>
            );
        };
    },
    { props: ["session", "dependencies", "run"] },
);
