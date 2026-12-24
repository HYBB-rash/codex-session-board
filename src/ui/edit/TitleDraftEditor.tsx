import { readText } from "../../i18n/core.js";
import { titleText } from "../../i18n/edit-title.js";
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
    const cancel = titleText(draft.phase === "waiting" ? "close" : "cancel");
    const issue = edits.issue(draft);
    const notice = issue
        ? issue.kind === "tooLong"
            ? titleText("tooLong", { limit: issue.limit })
            : titleText(issue.kind)
        : readText(draft.error);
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
                    aria-label={titleText(generating ? "generating" : "edit")}
                    readonly={draft.phase !== "editing"}
                    placeholder={titleText(generating ? "generatingPlaceholder" : "enter")}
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
                    aria-label={titleText(saving ? "saving" : "save")}
                    title={titleText("shortcut", { action: titleText("save"), key: "Enter" })}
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
                    title={titleText("shortcut", { action: cancel, key: "Esc" })}
                    disabled={saving}
                    onClick={() => edits.close(draft)}>
                    <BoardIcon name="close" />
                </button>
            </div>
            {notice && (
                <div class="notice" data-issue={issue?.kind} role="alert">
                    {notice}
                </div>
            )}
        </div>
    );
}
