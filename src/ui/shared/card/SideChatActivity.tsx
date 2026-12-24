import { computed, defineComponent, nextTick, type PropType, ref, watch } from "vue";
import type { SideChatActivity } from "../../../extensions/side-chat.js";
import { cardDetail, sideCount } from "../../../i18n/edit-card";

const states = ["waitingApproval", "waitingInput", "running"] as const;
let nextDetailsId = 0;

function summarize(activity: SideChatActivity) {
    const counts = { waitingApproval: 0, waitingInput: 0, running: 0 };
    for (const { state } of activity.items) counts[state]++;
    const present = states.filter((state) => counts[state] > 0);
    const key = states.map((state) => counts[state]).join("-");
    return { key, counts, present, tone: present[0] };
}

function focusDestination(button: HTMLButtonElement) {
    const owner = button.closest("[data-side-chat-host]");
    const group = button.closest("dialog, details");
    return (
        owner?.querySelector<HTMLElement>('[data-side-chat-focus="primary"]:enabled') ??
        owner?.querySelector<HTMLElement>("[data-side-chat-focus]:enabled") ??
        group?.querySelector<HTMLElement>(":scope > [data-side-chat-fallback]") ??
        group?.querySelector<HTMLElement>("[data-side-chat-fallback], summary")
    );
}

async function restoreFocus(button: HTMLButtonElement | undefined, visible: () => boolean) {
    const root = button?.getRootNode();
    if (!(root instanceof Document || root instanceof ShadowRoot) || root.activeElement !== button)
        return;
    await nextTick();
    const focused = root.activeElement;
    if (visible() || (focused && focused !== button && focused !== button?.ownerDocument.body))
        return;
    if (button) focusDestination(button)?.focus({ preventScroll: true });
}

function ActivityItems({ activity }: { activity: SideChatActivity }) {
    return (
        <ul class="side-chat-activity-items">
            {activity.items.map(({ threadId, title, titleMissing, state }) => (
                <li key={threadId} data-tone={state}>
                    <span>{titleMissing ? cardDetail("untitledSide") : title}</span>
                    <span>{cardDetail(state)}</span>
                </li>
            ))}
        </ul>
    );
}

export default defineComponent({
    props: { activity: { type: Object as PropType<SideChatActivity>, required: true } },
    setup(props) {
        const summary = computed(() => summarize(props.activity));
        const expanded = ref(false);
        const announce = ref(false);
        const text = computed(() => {
            const { present, counts } = summary.value;
            return present.map((state) => sideCount(state, { count: counts[state] })).join(" · ");
        });
        const toggle = ref<HTMLButtonElement>();
        const detailsId = `side-chat-activity-${++nextDetailsId}`;

        watch(
            () => summary.value.key,
            () => {
                announce.value = Boolean(summary.value.tone);
                if (announce.value) return;
                expanded.value = false;
                void restoreFocus(toggle.value, () => Boolean(summary.value.tone));
            },
        );

        function collapse(event: KeyboardEvent) {
            if (event.key !== "Escape" || !expanded.value) return;
            event.preventDefault();
            event.stopPropagation();
            expanded.value = false;
        }

        return () => (
            <div class="side-chat-activity">
                <div
                    class="side-chat-activity-reveal"
                    data-visible={Boolean(summary.value.tone)}
                    inert={!summary.value.tone}>
                    <div class="side-chat-activity-clip">
                        <div class="side-chat-activity-content">
                            <button
                                ref={toggle}
                                class="side-chat-activity-toggle"
                                data-action="side-chat-activity"
                                data-tone={summary.value.tone}
                                type="button"
                                aria-expanded={expanded.value}
                                aria-controls={detailsId}
                                onClick={() => {
                                    expanded.value = !expanded.value;
                                }}
                                onKeydown={collapse}>
                                <span class="side-chat-activity-icon" aria-hidden="true" />
                                <span class="side-chat-activity-copy">
                                    <span class="side-chat-activity-label">
                                        {cardDetail("sideChats")}
                                    </span>
                                    <span class="side-chat-activity-value" key={summary.value.key}>
                                        {text.value}
                                    </span>
                                </span>
                                <span class="side-chat-activity-chevron" aria-hidden="true" />
                            </button>
                            <div
                                class="side-chat-activity-reveal"
                                id={detailsId}
                                data-visible={expanded.value}
                                inert={!expanded.value}>
                                <div class="side-chat-activity-clip">
                                    <ActivityItems activity={props.activity} />
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <span class="side-chat-activity-announcement" role="status">
                    {announce.value ? cardDetail("activity", { summary: text.value }) : ""}
                </span>
            </div>
        );
    },
});
