import { computed, nextTick, type Ref, ref } from "vue";
import type { Dictate } from "../../extensions/desktop/sticky-dictation";
import { useVoiceSession } from "./voice-session";

export function useStickyVoice(
    input: Ref<HTMLTextAreaElement | undefined>,
    text: Ref<string>,
    notice: Ref<string>,
    dictate: Readonly<Ref<Dictate | undefined>>,
    disabled: Ref<boolean>,
) {
    const voice = useVoiceSession(() => (disabled.value ? undefined : dictate.value), notice);
    const partial = ref<string>();
    const display = computed({
        get: () => partial.value ?? text.value,
        set: (value: string) => {
            if (!voice.phase.value) text.value = value;
        },
    });

    function start(event: MouseEvent, shortcut?: Dictate) {
        const field = input.value;
        if (!field?.closest("dialog")?.open || (shortcut && shortcut !== dictate.value)) return;
        const original = text.value;
        const begin = shortcut ? original.length : field.selectionStart;
        const end = shortcut ? original.length : field.selectionEnd;
        const before = original.slice(0, begin);
        const after = original.slice(end);
        const insert = (part: string) => {
            const separate =
                shortcut && before.trim() && !before.endsWith("\n") && !part.startsWith("\n");
            return before + (separate ? "\n" : "") + part + after;
        };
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
