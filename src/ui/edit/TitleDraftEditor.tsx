import { BoardIcon } from "../browse/icon";
import type { createTitleEdits, TitleDraft } from "./title-edits";

export function TitleDraftEditor({
    draft,
    edits,
}: {
    draft: TitleDraft;
    edits: ReturnType<typeof createTitleEdits>;
}) {
    const generating = draft.phase === "generating";
    const saving = draft.phase === "saving";
    const cancel = draft.phase === "waiting" ? "关闭标题编辑" : "取消编辑标题";
    const issue = edits.issue(draft);
    const notice = issue || draft.error;
    const confirm = !issue && !generating && !saving && draft.text.trim().length > 0;
    function keydown(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
            event.stopPropagation();
            event.preventDefault();
            if (!saving) edits.close(draft);
        } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
            event.preventDefault();
            if (!event.repeat && confirm) void edits.submit(draft);
        }
    }
    return (
        <div data-card-title-editor="">
            <div class="title-draft-row" aria-busy={generating || saving}>
                <input
                    type="text"
                    onKeydown={keydown}
                    data-action="title-draft"
                    aria-label={generating ? "正在生成标题" : "编辑建议标题"}
                    readonly={draft.phase !== "editing"}
                    placeholder={generating ? "正在生成标题…" : "输入会话标题"}
                    value={draft.text}
                    onInput={(event) => {
                        draft.text = (event.target as HTMLInputElement).value;
                        draft.error = "";
                    }}
                />
                <button
                    type="button"
                    class="quiet"
                    onKeydown={keydown}
                    data-action="save-title"
                    aria-label={saving ? "正在保存标题" : "保存标题"}
                    title="保存标题 (Enter)"
                    disabled={!confirm}
                    onClick={() => void edits.submit(draft)}>
                    <BoardIcon name="confirm" />
                </button>
                <button
                    type="button"
                    class="quiet"
                    onKeydown={keydown}
                    data-action="cancel-title"
                    aria-label={cancel}
                    title={`${cancel} (Esc)`}
                    disabled={saving}
                    onClick={() => edits.close(draft)}>
                    <BoardIcon name="close" />
                </button>
            </div>
            {notice && (
                <div class="notice" role="alert">
                    {notice}
                </div>
            )}
        </div>
    );
}
