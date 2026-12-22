import { defineComponent, onBeforeUnmount, onMounted, onUpdated, ref } from "vue";

export function UnreadTurn() {
    return <span class="session-unread" role="img" aria-label="有未读回复" title="有未读回复" />;
}

export function SideChatFailure() {
    const message = "旁聊失败，主会话状态不受影响";
    return (
        <span class="side-chat-failure" role="note" aria-label={message} title={message}>
            旁聊失败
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
    const label = `${project.summary}，点击查看项目详情`;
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
                    <span class="note-toggle note-more">查看完整备注</span>
                    <span class="note-toggle note-less">收起备注</span>
                </summary>
                <div class="note-full">{props.note}</div>
            </details>
        );
    },
});
