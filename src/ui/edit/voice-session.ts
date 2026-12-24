import { onBeforeUnmount, type Ref, ref, watch } from "vue";
import type { Dictate } from "../../extensions/desktop/sticky-dictation";

function failure(error: unknown) {
    switch (error instanceof Error ? error.name : "") {
        case "NotAllowedError":
        case "SecurityError":
            return "请允许桌面客户端使用麦克风。";
        case "NotFoundError":
            return "没有找到麦克风。";
        case "NotReadableError":
            return "麦克风正忙或不可用，请稍后再试。";
        default:
            return "听写未完成，原文已保留。可以重试或直接输入。";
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
    notice: Ref<string>,
    polish?: Polish,
) {
    const phase = ref<"启动中" | "录音中" | "转录中" | "润色中">();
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
        phase.value = "启动中";
        elapsed.value = 0;
        let ticking: number | undefined;
        let requested = false;
        const current = () => !signal.aborted && !retired && available() === run;
        const recording = () => current() && !polishing;
        const timeout = () => {
            if (signal.aborted) return;
            notice.value = "听写超时，原文已保留。";
            controller.abort();
        };
        let timer = window.setTimeout(timeout, 20000);
        const unwatch = watch(
            available,
            () => {
                notice.value = "听写已中断，原文已保留。";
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
                notice.value = "没听清，再说一次吧。";
                return;
            }
            notice.value = "";
            let text = transcript;
            if (polish) {
                window.clearTimeout(timer);
                window.clearInterval(ticking);
                finish = undefined;
                phase.value = "润色中";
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
                    if (!current() || phase.value !== "启动中") return;
                    phase.value = "录音中";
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
                    if (!recording() || phase.value === "转录中") return;
                    window.clearInterval(ticking);
                    window.clearTimeout(timer);
                    phase.value = "转录中";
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
