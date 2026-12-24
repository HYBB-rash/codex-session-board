export async function continuousReview(mount) {
    const panel = document.querySelector("main");
    panel.style.height = "620px";
    const sessions = Array.from({ length: 3 }, (_, index) => {
        const id = crypto.randomUUID();
        return {
            ...initialCard(),
            id,
            threadId: id,
            accessId: "current",
            title: `Review ${index}`,
            canArchive: index < 2,
            createdAt: 30 - index,
        };
    });
    const writes = [];
    const request = async (path, args) => {
        if (path === "/api/sessions")
            return {
                states: { review: "待审阅" },
                sessions: structuredClone(sessions),
                health: { connected: true },
                projectCatalog: { loaded: true, items: [] },
            };
        if (path === "/api/archive") {
            const receipt = Promise.withResolvers();
            writes.push({ ...receipt, id: args.id });
            return receipt.promise;
        }
        return {};
    };
    const stop = mount(panel, request, () => {}, { open() {}, close() {} });
    const root = panel.firstElementChild.shadowRoot;
    const rows = () => [...root.querySelectorAll("#column-review article.card")];
    const button = (card) => card.querySelector(".archive-check");
    try {
        await until(() => rows().length === 3, "missing review queue");
        const [first, second, third] = rows();
        const top = first.getBoundingClientRect().top;
        button(first).focus();
        button(first).click();
        await until(() => rows().length === 2, "first archive stalled");
        requireInBrowser(
            root.activeElement === button(second) && writes[0].id === first.dataset.id,
            "archive did not keep the next review within keyboard reach",
        );
        const held = new KeyboardEvent("keydown", {
            key: "Enter",
            repeat: true,
            bubbles: true,
            cancelable: true,
        });
        requireInBrowser(!button(second).dispatchEvent(held), "held Enter repeated archive");
        for (const animation of second.getAnimations()) animation.finish();
        sessions.shift();
        writes[0].resolve({ item: { id: first.dataset.id, status: "archived" } });
        await until(
            () => Math.abs(second.getBoundingClientRect().top - top) < 1,
            "next review did not settle at the same position",
        );
        requireInBrowser(
            writes.length === 1 && root.activeElement === button(second),
            "the first receipt changed focus or sent another archive",
        );
        button(second).click();
        await until(() => rows().length === 1, "second archive stalled");
        requireInBrowser(
            root.activeElement === third.querySelector(".card-title") && writes.length === 2,
            "a disabled archive received focus or skipped the next review",
        );
        writes[1].resolve({ item: { id: second.dataset.id, status: "rejected" } });
        await until(() => rows().length === 2, "rejection did not restore review");
        requireInBrowser(
            root.activeElement === third.querySelector(".card-title"),
            "rejection moved the current reading target",
        );
    } finally {
        stop();
    }
}
