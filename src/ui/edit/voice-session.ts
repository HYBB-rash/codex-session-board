import { onBeforeUnmount, type Ref, ref, watch } from "vue";
import type { Dictate } from "../../extensions/desktop/sticky-dictation";
import type { VoiceIssue } from "../../i18n/edit-voice";

export type VoiceNotice = VoiceIssue | (() => string) | undefined;
export type VoicePhase = "starting" | "recording" | "transcribing" | "polishing";

function failure(error: unknown): VoiceIssue {
    switch (error instanceof Error ? error.name : "") {
        case "NotAllowedError":
        case "SecurityError":
            return "denied";
        case "NotFoundError":
            return "missing";
        case "NotReadableError":
            return "unavailable";
        default:
            return "failed";
    }
}

interface VoiceTarget {
    preview?(text: string): void;
    level?(value: number): void;
    commit(transcript: string, stoppedByUser: boolean): void;
    closed(): void;
}

function meter(signal: AbortSignal, level: VoiceTarget["level"]) {
    if (!level) return {};
    return {
        level(value: number) {
            if (!signal.aborted) level(value);
        },
    };
}

type Polish = (text: string, signal: AbortSignal) => Promise<string>;

async function clean(polish: Polish, raw: string, signal: AbortSignal) {
    const fallback = new Promise<string>((resolve) => {
        signal.addEventListener("abort", () => resolve(raw), { once: true });
    });
    try {
        const result = await Promise.race([fallback, polish(raw, signal)]);
        return !signal.aborted && result.trim() ? result : raw;
    } catch {
        return raw;
    }
}

export function useVoiceSession(
    available: () => Dictate | undefined,
    notice: Ref<VoiceNotice>,
    polish?: Polish,
) {
    const phase = ref<VoicePhase>();
    let polishing: AbortController | undefined;
    const elapsed = ref(0);
    let active: AbortController | undefined;
    let finish: (() => void) | undefined;
    let retired = false;

    function cancel() {
        active?.abort();
    }

    async function start(event: MouseEvent, target: VoiceTarget) {
        if (!event.isTrusted || active || document.hidden || retired) return;
        const run = available();
        if (!run) return;
        const controller = new AbortController();
        const { signal } = controller;
        active = controller;
        phase.value = "starting";
        elapsed.value = 0;
        let ticking: number | undefined;
        let requested = false;
        const current = () => !signal.aborted && !retired && available() === run;
        const recording = () => current() && !polishing;
        const timeout = () => {
            if (signal.aborted) return;
            notice.value = "timeout";
            controller.abort();
        };
        let timer = window.setTimeout(timeout, 20000);
        const unwatch = watch(
            available,
            () => {
                notice.value = "interrupted";
                controller.abort();
            },
            { flush: "sync" },
        );
        signal.addEventListener(
            "abort",
            () => {
                unwatch();
                window.clearTimeout(timer);
                window.clearInterval(ticking);
                polishing?.abort();
                polishing = undefined;
                active = undefined;
                finish = undefined;
                phase.value = undefined;
                target.closed();
            },
            { once: true },
        );
        async function deliver(transcript: string) {
            if (!current()) return;
            if (!transcript.trim()) {
                notice.value = "empty";
                return;
            }
            notice.value = undefined;
            let text = transcript;
            if (polish) {
                window.clearTimeout(timer);
                window.clearInterval(ticking);
                finish = undefined;
                phase.value = "polishing";
                target.preview?.(transcript);
                const task = new AbortController();
                polishing = task;
                timer = window.setTimeout(() => task.abort(), 8000);
                text = await clean(polish, transcript, task.signal);
                if (!current()) return;
            }
            unwatch();
            target.commit(text, requested);
        }
        try {
            const transcript = await run({
                signal,
                recording(stop) {
                    if (!current() || phase.value !== "starting") return;
                    phase.value = "recording";
                    const since = performance.now();
                    ticking = window.setInterval(() => {
                        elapsed.value = Math.floor((performance.now() - since) / 1000);
                    }, 500);
                    finish = () => {
                        if (!current() || requested) return;
                        requested = true;
                        stop();
                    };
                    window.clearTimeout(timer);
                },
                stopping() {
                    if (!recording() || phase.value === "transcribing") return;
                    window.clearInterval(ticking);
                    window.clearTimeout(timer);
                    phase.value = "transcribing";
                    finish = undefined;
                    timer = window.setTimeout(timeout, 30000);
                },
                ...meter(signal, target.level),
                preview(value) {
                    if (recording() && typeof value === "string" && value) target.preview?.(value);
                },
            });
            await deliver(transcript);
        } catch (error) {
            if (current()) notice.value = failure(error);
        } finally {
            controller.abort();
        }
    }

    onBeforeUnmount(() => {
        retired = true;
        cancel();
    });
    return {
        phase,
        elapsed,
        start,
        stop: () => finish?.(),
        skip: () => polishing?.abort(),
        cancel,
    };
}
