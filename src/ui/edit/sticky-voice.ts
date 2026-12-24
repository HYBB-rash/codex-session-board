import { computed, nextTick, type Ref, ref } from "vue";
import type { Dictate } from "../../extensions/desktop/sticky-dictation";
import { useVoiceSession, type VoiceNotice } from "./voice-session";

export function useStickyVoice(
    input: Ref<HTMLTextAreaElement | undefined>,
    text: Ref<string>,
    notice: Ref<VoiceNotice>,
    dictate: Readonly<Ref<Dictate | undefined>>,
    disabled: Ref<boolean>,
    polish?: (transcript: string, signal: AbortSignal) => Promise<string>,
) {
    const voice = useVoiceSession(
        () => (disabled.value ? undefined : dictate.value),
        notice,
        polish,
    );
    const partial = ref<string>();
    const display = computed({
        get: () => partial.value ?? text.value,
        set: (value: string) => {
            if (!voice.phase.value) text.value = value;
        },
    });

    function start(event: MouseEvent) {
        const field = input.value;
        if (!field?.closest("dialog")?.open) return;
        const original = text.value;
        const begin = field.selectionStart;
        const end = field.selectionEnd;
        const before = original.slice(0, begin);
        const after = original.slice(end);
        const insert = (part: string) => before + part + after;
        let selection: [number, number] = [begin, end];
        return voice.start(event, {
            preview: (part) => {
                partial.value = insert(part);
            },
            commit: (part) => {
                if (!field.closest("dialog")?.open || original !== text.value) return;
                text.value = insert(part);
                const caret = text.value.length - after.length;
                selection = [caret, caret];
            },
            closed() {
                partial.value = undefined;
                void nextTick().then(() => {
                    if (disabled.value || voice.phase.value || !field.closest("dialog")?.open)
                        return;
                    field.focus();
                    field.setSelectionRange(...selection);
                });
            },
        });
    }
    return { ...voice, display, dictate, start };
}
