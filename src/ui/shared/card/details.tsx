import { defineComponent, onBeforeUnmount, onMounted, onUpdated, ref } from "vue";
import { cardDetail } from "../../../i18n/edit-card";

export function UnreadTurn() {
    return (
        <span
            class="session-unread"
            role="img"
            aria-label={cardDetail("unread")}
            title={cardDetail("unread")}
        />
    );
}

export function SideChatFailure() {
    const message = cardDetail("failureHint");
    return (
        <span class="side-chat-failure" role="note" aria-label={message} title={message}>
            {cardDetail("failure")}
        </span>
    );
}

export interface ProjectTag {
    label: string;
    summary: string;
    pending: boolean;
    info: string[];
}

export function CardProject({ project }: { project: ProjectTag }) {
    const label = cardDetail("project", { project: project.summary });
    return (
        <details class={["project-tag", { pending: project.pending }]}>
            <summary title={label} aria-label={label}>
                {project.summary}
            </summary>
            <div class="project-info">{project.info.join("\n")}</div>
        </details>
    );
}

export const CardNote = defineComponent({
    props: { note: { type: String, required: true } },
    setup(props) {
        const details = ref<HTMLDetailsElement>();
        const summary = ref<HTMLElement>();
        const measure = () => {
            const node = details.value;
            const preview = node?.querySelector<HTMLElement>(".note-preview");
            if (!node || !preview || node.open) return;
            const overflow = preview.scrollHeight > preview.clientHeight + 1;
            node.classList.toggle("expandable", overflow);
            if (summary.value) summary.value.tabIndex = overflow ? 0 : -1;
        };
        const observer = new ResizeObserver(measure);
        onMounted(() => {
            if (details.value) observer.observe(details.value);
            measure();
            summary.value?.addEventListener("click", preventUnneededExpansion);
        });
        onBeforeUnmount(() => {
            summary.value?.removeEventListener("click", preventUnneededExpansion);
            observer.disconnect();
        });
        onUpdated(measure);
        function preventUnneededExpansion(event: MouseEvent) {
            if (!details.value?.classList.contains("expandable")) event.preventDefault();
        }
        return () => (
            <details ref={details} class="card-note muted-caption note-details" onToggle={measure}>
                <summary ref={summary} data-action="note">
                    <span class="note-preview">{props.note}</span>
                    <span class="note-toggle note-more">{cardDetail("showNote")}</span>
                    <span class="note-toggle note-less">{cardDetail("hideNote")}</span>
                </summary>
                <div class="note-full">{props.note}</div>
            </details>
        );
    },
});
