import type { ComposerAccess, ComposerDraft } from "../../composer/contract.js";

export function claimReviewDraft(
    composer: ComposerAccess,
    id: string,
    start: () => Promise<unknown>,
    save: (draft: ComposerDraft, requestId: string) => Promise<void>,
) {
    return composer.claim({
        id,
        start,
        submit: async ({ draft, requestId }) => {
            if (draft.text.trim() === "" && draft.attachments.length === 0) {
                throw new Error("请输入审阅内容或添加附件");
            }
            return save(draft, requestId);
        },
        saved() {},
    });
}
