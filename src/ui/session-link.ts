import { shallowRef } from "vue";
import { cardSelector } from "./session";

export function createSessionLinkCopy(root: HTMLElement, lifetime: AbortSignal) {
    const copied = shallowRef<{ id: string; url: string }>();
    const dialog = root.querySelector<HTMLDialogElement>("#session-link-copy");
    const field = dialog?.querySelector("textarea");
    const status = root.querySelector("#session-link-status");
    let dialogCard: string | undefined;
    let latest: (() => boolean) | undefined;
    let timer: number | undefined;

    dialog?.addEventListener("close", () => {
        if (!field || !dialogCard || lifetime.aborted) return;
        field.value = "";
        const card = root.querySelector(cardSelector(dialogCard));
        const target = card?.querySelector<HTMLButtonElement>(".session-link-icon:enabled");
        (target ?? root.querySelector<HTMLElement>("#project-filter"))?.focus();
        dialogCard = undefined;
    });
    lifetime.addEventListener("abort", () => window.clearTimeout(timer), { once: true });

    async function copy(id: string, url: string, current: () => boolean) {
        latest = current;
        try {
            await navigator.clipboard.writeText(url);
        } catch {
            if (lifetime.aborted || latest !== current || !current() || !dialog || !field) return;
            dialogCard = id;
            field.value = url;
            if (!dialog.open) dialog.showModal();
            field.focus();
            field.select();
            return;
        }
        if (lifetime.aborted || latest !== current || !current()) return;
        if (status) status.textContent = "已复制会话链接";
        copied.value = { id, url };
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
            copied.value = undefined;
            if (status) status.textContent = "";
        }, 2600);
    }

    function update() {
        if (!latest || latest()) return;
        latest = undefined;
        window.clearTimeout(timer);
        copied.value = undefined;
        if (status) status.textContent = "";
        if (field) field.value = "";
        if (dialog?.open) dialog.close();
    }

    return { copy, copied, update };
}
