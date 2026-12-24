import { defineComponent, nextTick, ref, shallowRef, watch } from "vue";
import type { Dictate } from "../../../extensions/desktop/sticky-dictation";
import type { BoardControls } from "../../columns";
import { reasonDraft, reasonDraftNotice } from "../../edit/drafts";
import { useVoiceSession } from "../../edit/voice-session";
import type { BoardSession } from "../../session";
import { StickyMic } from "./StickyMic";

interface RecorderProps {
    session: BoardSession;
    dependencies: BoardControls;
    run: Dictate;
}

function Wave({ levels, elapsed }: { levels: number[]; elapsed: number }) {
    const clock = Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0");
    return (
        <>
            <span class="voice-state voice-recording" role="status" aria-label="录音中">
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

function Progress({ phase, preview }: { phase: string; preview: string }) {
    if (phase === "润色中")
        return (
            <span class="sticky-polishing" role="status">
                润色中
                <span>{preview}</span>
            </span>
        );
    return <span role="status">{phase === "启动中" ? "正在准备中…" : "正在转录…"}</span>;
}

function useCardSpeech(props: RecorderProps) {
    const { session, dependencies, run } = props;
    const { reason } = dependencies;
    const notice = ref("");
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
        if (draft === undefined || draft === text)
            reasonDraft(session, text, "保存失败，已保留草稿。请点铅笔核对。");
    }

    async function commit(part: string, stoppedByUser: boolean) {
        if (reasonDraft(session) !== undefined) return;
        const text = [session.deferReason?.trimEnd(), part.trim()].filter(Boolean).join("\n");
        if (!stoppedByUser || text.length > 2000) {
            reasonDraft(
                session,
                text,
                text.length > 2000
                    ? "超过 2000 字，已留作草稿。请点铅笔精简。"
                    : "听写已自动结束，请点铅笔核对草稿。",
            );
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
            reasonDraft(session, draft, "有未保存的便签，请先点铅笔核对。");
            return;
        }
        notice.value = "";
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
                notice.value = "";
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
                (!previous || (restore && (current === "转录中" || current === "润色中")))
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
            const recording = phase.value === "录音中";
            if (phase.value)
                return (
                    <fieldset
                        ref={area}
                        class="sticky-recorder"
                        aria-label="便利贴听写"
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
                            aria-label="取消听写"
                            title="取消听写"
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
                        {phase.value === "润色中" && (
                            <button
                                type="button"
                                class="voice-skip"
                                aria-label="跳过润色，使用原文"
                                onClick={trusted(skip)}>
                                用原文
                            </button>
                        )}
                        {recording && (
                            <button
                                type="button"
                                class="sticky-stop"
                                aria-label="停止并保存"
                                title="停止并保存"
                                onClick={trusted(stop)}
                            />
                        )}
                    </fieldset>
                );
            const feedback = notice.value || reasonDraftNotice(props.session);
            return (
                <>
                    <button
                        ref={mic}
                        type="button"
                        class="sticky-mic"
                        data-action="dictate-defer-reason"
                        aria-label={`听写搁置原因：${props.session.title}`}
                        title="使用 Codex 听写，停止后直接保存到便利贴"
                        disabled={!props.dependencies.actions(props.session).canOpenEditor}
                        onClick={start}>
                        <StickyMic />
                    </button>
                    {feedback && (
                        <div class="sticky-feedback" role="alert">
                            {feedback}
                        </div>
                    )}
                </>
            );
        };
    },
    { props: ["session", "dependencies", "run"] },
);
