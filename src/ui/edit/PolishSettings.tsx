import { computed, defineComponent, onBeforeUnmount, ref } from "vue";
import { searchTerms } from "../../i18n/core";
import { polishText, voiceText } from "../../i18n/edit-voice";
import { BoardIcon } from "../browse/icon";
import type { BoardPageOptions } from "../mount";
import { type Choice, Selection } from "../shared/selection";
import {
    type PolishPreferences,
    polishPreferences,
    setPolishPreferences,
} from "./polish-preferences";

interface Props {
    account: string;
    models: NonNullable<BoardPageOptions["polishModels"]>;
}

const automatic = "default";
const optionId = (model: string) => `model:${model}`;

export const PolishSettings = defineComponent(
    (props: Props) => {
        const dialog = ref<HTMLDialogElement>();
        const settings = ref(polishPreferences(props.account));
        const notice = ref<"loadFailed" | "saveFailed" | "unavailable">();
        const options = ref<Choice[]>([]);
        const loading = ref(false);
        const status = computed(() => (loading.value ? "loading" : notice.value));
        let task: AbortController | undefined;
        const selected = computed(() =>
            settings.value.model ? optionId(settings.value.model) : automatic,
        );
        const choices = computed(() => {
            const model = settings.value.model;
            const entries: Choice[] = [
                {
                    id: automatic,
                    name: polishText("automatic"),
                    keywords: searchTerms(polishText.catalog.automatic),
                },
                ...options.value,
            ];
            if (model && !entries.some((item) => item.id === selected.value))
                entries.push({ id: selected.value, name: model, disabled: true });
            return entries;
        });

        function close() {
            task?.abort();
            task = undefined;
            loading.value = false;
        }
        onBeforeUnmount(close);
        async function load() {
            close();
            const current = new AbortController();
            task = current;
            loading.value = true;
            notice.value = undefined;
            try {
                const models = await props.models(props.account, current.signal);
                if (current.signal.aborted) return;
                options.value = models.map(({ id, name }) => ({
                    id: optionId(id),
                    name,
                    ...(id !== name && { description: id }),
                }));
                if (choices.value.some((entry) => entry.id === selected.value && entry.disabled))
                    notice.value = "unavailable";
            } catch {
                if (!current.signal.aborted) notice.value = "loadFailed";
            } finally {
                if (task === current) loading.value = false;
            }
        }
        function open() {
            settings.value = polishPreferences(props.account);
            options.value = [];
            notice.value = undefined;
            dialog.value?.showModal();
            if (settings.value.enabled) void load();
        }
        function update(next: PolishPreferences) {
            if (!setPolishPreferences(props.account, next)) {
                notice.value = "saveFailed";
                return;
            }
            const reload = !settings.value.enabled && next.enabled;
            settings.value = next;
            notice.value = undefined;
            if (!next.enabled) close();
            if (reload) void load();
        }
        function choose(id: string) {
            if (loading.value || !settings.value.enabled) return;
            update({
                enabled: true,
                model: id === automatic ? null : id.slice("model:".length),
            });
        }

        return () => (
            <>
                <button
                    type="button"
                    class="quiet"
                    id="polish-settings"
                    aria-haspopup="dialog"
                    title={polishText("settings")}
                    aria-label={polishText("settings")}
                    onClick={open}>
                    <BoardIcon name="manage" />
                </button>
                <dialog
                    id="polish-dialog"
                    ref={dialog}
                    aria-labelledby="polish-heading"
                    onCancel={close}
                    onClose={() => {
                        if (!dialog.value?.open) close();
                    }}>
                    <h2 id="polish-heading">{voiceText("heading")}</h2>
                    <label class="polish-toggle">
                        <input
                            type="checkbox"
                            checked={settings.value.enabled}
                            onChange={(event) => {
                                const field = event.target as HTMLInputElement;
                                update({ ...settings.value, enabled: field.checked });
                                field.checked = settings.value.enabled;
                            }}
                        />
                        {polishText("toggle")}
                    </label>
                    <p>{polishText("summary")}</p>
                    <form method="dialog" onSubmit={close}>
                        <label for="polish-model">{polishText("model")}</label>
                        <Selection
                            id="polish-model"
                            label={polishText("model")}
                            options={choices.value}
                            selected={selected.value}
                            onChoose={choose}
                            disabled={!settings.value.enabled || loading.value}
                            search={choices.value.length > 8 ? polishText("search") : ""}
                        />
                        <p class="muted-caption">{polishText("disclosure")}</p>
                        {status.value && (
                            <div role="status" class="notice" data-issue={status.value}>
                                {polishText(status.value)}
                            </div>
                        )}
                        <div class="dialog-actions">
                            <button type="submit">{polishText("done")}</button>
                        </div>
                    </form>
                </dialog>
            </>
        );
    },
    { props: ["account", "models"] },
);
