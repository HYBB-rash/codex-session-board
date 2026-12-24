import { computed, defineComponent, onBeforeUnmount, ref } from "vue";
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

const automatic = { id: "default", name: "跟随默认模型" };
const optionId = (model: string) => `model:${model}`;

export const PolishSettings = defineComponent(
    (props: Props) => {
        const dialog = ref<HTMLDialogElement>();
        const settings = ref(polishPreferences(props.account));
        const notice = ref("");
        const options = ref<Choice[]>([]);
        const loading = ref(false);
        let task: AbortController | undefined;
        const selected = computed(() =>
            settings.value.model ? optionId(settings.value.model) : automatic.id,
        );
        const choices = computed(() => {
            const model = settings.value.model;
            const entries: Choice[] = [automatic, ...options.value];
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
            notice.value = "";
            try {
                const models = await props.models(props.account, current.signal);
                if (current.signal.aborted) return;
                options.value = models.map(({ id, name }) => ({
                    id: optionId(id),
                    name,
                    ...(id !== name && { description: id }),
                }));
                if (choices.value.some((entry) => entry.id === selected.value && entry.disabled))
                    notice.value = "所选模型当前不可用，将保留原始转写。";
            } catch {
                if (!current.signal.aborted)
                    notice.value = "未能读取模型列表。重新打开设置可重试。";
            } finally {
                if (task === current) loading.value = false;
            }
        }
        function open() {
            settings.value = polishPreferences(props.account);
            options.value = [];
            notice.value = "";
            dialog.value?.showModal();
            if (settings.value.enabled) void load();
        }
        function update(next: PolishPreferences) {
            if (!setPolishPreferences(props.account, next)) {
                notice.value = "无法保存设置，请检查本地存储。";
                return;
            }
            const reload = !settings.value.enabled && next.enabled;
            settings.value = next;
            notice.value = "";
            if (!next.enabled) close();
            if (reload) void load();
        }
        function choose(id: string) {
            if (loading.value || !settings.value.enabled) return;
            update({
                enabled: true,
                model: id === automatic.id ? null : id.slice("model:".length),
            });
        }

        return () => (
            <>
                <button
                    type="button"
                    class="quiet"
                    id="polish-settings"
                    aria-haspopup="dialog"
                    title="便利贴听写设置"
                    aria-label="便利贴听写设置"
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
                    <h2 id="polish-heading">便利贴听写</h2>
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
                        AI 润色
                    </label>
                    <p>去掉口头禅和重复，补充必要的标点。等待时可选「用原文」。</p>
                    <form method="dialog" onSubmit={close}>
                        <label for="polish-model">润色模型</label>
                        <Selection
                            id="polish-model"
                            label="润色模型"
                            options={choices.value}
                            selected={selected.value}
                            onChoose={choose}
                            disabled={!settings.value.enabled || loading.value}
                            search={choices.value.length > 8 ? "搜索模型" : ""}
                        />
                        <p class="muted-caption">
                            开启后，所选模型会收到转写、会话标题、最近一条回复片段和已有便利贴文字。超时或失败时保留原文。
                        </p>
                        {(loading.value || notice.value) && (
                            <div role="status" class="notice">
                                {loading.value ? "正在读取模型…" : notice.value}
                            </div>
                        )}
                        <div class="dialog-actions">
                            <button type="submit">完成</button>
                        </div>
                    </form>
                </dialog>
            </>
        );
    },
    { props: ["account", "models"] },
);
