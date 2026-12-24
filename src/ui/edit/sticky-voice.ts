import {
    computed,
    type InjectionKey,
    inject,
    nextTick,
    onBeforeUnmount,
    onMounted,
    type Ref,
    ref,
    shallowRef,
    watch,
} from "vue";
import type { Dictate } from "../../extensions/desktop/sticky-dictation";

export type OpenDictation = () => Promise<Dictate | undefined>;
export const stickyVoice: InjectionKey<OpenDictation | undefined> = Symbol("stickyVoice");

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

export function useStickyVoice(
    input: Ref<HTMLTextAreaElement | undefined>,
    text: Ref<string>,
    notice: Ref<string>,
    disabled: Ref<boolean>,
) {
    const open = inject(stickyVoice, undefined);
    const dictate = shallowRef<Dictate>();
    const phase = ref<"启动中" | "录音中" | "转录中">();
    const partial = ref<string>();
    const display = computed({
        get: () => partial.value ?? text.value,
        set: (value: string) => {
            if (!phase.value) text.value = value;
        },
    });
    const elapsed = ref(0);
    let ticking: number | undefined;
    let active: AbortController | undefined;
    let selection: [number, number] = [0, 0];
    let stop: (() => void) | undefined;
    let timer: number | undefined;
    let retired = false;

    function reset() {
        window.clearInterval(ticking);
        window.clearTimeout(timer);
        active?.abort();
        active = undefined;
        stop = undefined;
        phase.value = undefined;
        partial.value = undefined;
    }

    function cancel() {
        if (input.value) void restore(input.value, ...selection);
        else reset();
    }

    function timeout(ms: number) {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
            cancel();
            notice.value = "听写超时，原文已保留。";
        }, ms);
    }

    function record(controller: AbortController, run: Dictate, insert: (part: string) => string) {
        const current = () => active === controller;
        return run({
            signal: controller.signal,
            recording(finish) {
                if (!current()) return;
                phase.value = "录音中";
                const since = performance.now();
                elapsed.value = 0;
                ticking = window.setInterval(() => {
                    elapsed.value = Math.floor((performance.now() - since) / 1000);
                }, 500);
                stop = finish;
                window.clearTimeout(timer);
            },
            stopping() {
                if (!current()) return;
                window.clearInterval(ticking);
                phase.value = "转录中";
                stop = undefined;
                timeout(30000);
            },
            preview(value) {
                if (current() && typeof value === "string" && value) partial.value = insert(value);
            },
        });
    }
    async function restore(field: HTMLTextAreaElement, begin: number, end: number) {
        reset();
        await nextTick();
        if (retired || disabled.value || active) return;
        field.focus();
        field.setSelectionRange(begin, end);
    }

    function start(event: MouseEvent) {
        const field = input.value;
        if (!event.isTrusted || !field || !dictate.value || active || disabled.value || retired)
            return;
        return listen(field, dictate.value);
    }

    async function listen(field: HTMLTextAreaElement, run: Dictate) {
        const original = text.value;
        const begin = field.selectionStart;
        const end = field.selectionEnd;
        selection = [begin, end];
        const insert = (part: string) => original.slice(0, begin) + part + original.slice(end);
        const controller = new AbortController();
        active = controller;
        phase.value = "启动中";
        timeout(20000);
        const current = () =>
            active === controller && !disabled.value && !retired && original === text.value;
        let caret = begin;
        try {
            const transcript = await record(controller, run, insert);
            if (!current()) return;
            if (!transcript.trim()) {
                notice.value = "没听清，再说一次吧。";
                return;
            }
            text.value = insert(transcript);
            caret = begin + transcript.length;
            notice.value = "";
        } catch (error) {
            if (current()) notice.value = failure(error);
        } finally {
            if (active === controller) await restore(field, caret, caret === begin ? end : caret);
        }
    }

    onMounted(async () => {
        if (!open) return;
        const available = await open().catch(() => undefined);
        if (!retired) dictate.value = available;
    });
    watch(
        disabled,
        (value) => {
            if (value && active) reset();
        },
        { flush: "sync" },
    );
    const hide = () => {
        if (document.hidden) reset();
    };
    onMounted(() => {
        document.addEventListener("visibilitychange", hide);
        window.addEventListener("pagehide", reset);
    });
    onBeforeUnmount(() => {
        retired = true;
        document.removeEventListener("visibilitychange", hide);
        window.removeEventListener("pagehide", reset);
        reset();
    });
    return { display, phase, elapsed, dictate, start, cancel, stop: () => stop?.() };
}
