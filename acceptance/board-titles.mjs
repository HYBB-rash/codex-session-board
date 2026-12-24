export async function suggestedTitles(mount) {
    const root = document.querySelector("main").attachShadow({ mode: "open" });
    const card = {
        ...initialCard(),
        source: "codex",
        accessId: "first",
        title: "🔎｜调研旧项目",
        accountScope: "b".repeat(64),
        catalogCurrent: true,
    };
    const suggestions = [];
    const renames = [];
    const cloud = [];
    const openings = [];
    let available = true;
    const request = async (path, body) => {
        if (path === "/api/sessions")
            return {
                accountScope: card.accountScope,
                states: { review: "待审阅", blocked: "已阻塞" },
                sessions: [structuredClone(card)],
                health: { connected: true },
                projectCatalog: { loaded: true, items: [] },
            };
        if (path === "/api/cloud-rename") {
            cloud.push(body);
            if (cloud.length === 2 || cloud.length === 3) {
                card.confirmedCloudTitle = card.title;
                card.title = body.title;
                card.canRename = false;
                return { status: "pending" };
            }
            card.title = body.title;
            return { status: "confirmed", row: structuredClone(card) };
        }
        return {};
    };
    const unmount = mount(root, request, {
        close: () => openings.push("close"),
        conversation: { open: () => openings.push("open"), close() {} },
        titles: {
            available: () => available,
            suggest(session, signal) {
                const pending = Promise.withResolvers();
                suggestions.push({ ...pending, session, signal });
                return pending.promise;
            },
            rename(session, title) {
                const pending = Promise.withResolvers();
                renames.push({ ...pending, session, title });
                return pending.promise;
            },
        },
    });
    const find = (selector) => root.querySelector(selector);
    const control = (action) => find(`[data-action="${action}"]`);
    const start = () => control("suggest-title");
    const input = () => control("title-draft");
    const confirm = () => control("save-title");
    const cancel = () => control("cancel-title");
    const title = () => find(".card-title")?.textContent.trim();
    function refresh(fields) {
        Object.assign(card, fields);
        find("#refresh").click();
    }
    function key(key, isComposing = false) {
        input().dispatchEvent(
            new KeyboardEvent("keydown", { key, isComposing, bubbles: true, composed: true }),
        );
    }
    function type(value) {
        input().value = value;
        input().dispatchEvent(new Event("input", { bubbles: true }));
    }
    try {
        await until(start, "missing AI title action");
        requireInBrowser(!suggestions.length, "AI was called before a click");
        start().click();
        await until(input, "missing progress");
        requireInBrowser(input().readOnly && confirm().disabled, "generation was editable");
        suggestions[0].resolve("🎯｜识别主线");
        await until(() => input()?.value === "🎯｜识别主线", "suggestion not offered");
        requireInBrowser(
            root.activeElement === input() && !renames.length,
            "premature save or focus lost",
        );
        key("Enter", true);
        requireInBrowser(!renames.length, "IME confirmation sent a rename");
        key("Escape");
        await until(() => title() === card.title, "Escape lost the original title");
        requireInBrowser(
            root.activeElement === start() && !openings.length,
            "Escape closed the board",
        );
        start().click();
        await until(cancel, "missing cancel");
        cancel().click();
        suggestions[1].resolve("迟到的建议");
        await until(start, "cancel failed");
        requireInBrowser(
            suggestions[1].signal.aborted && !renames.length,
            "canceled request still live",
        );
        start().click();
        suggestions[2].resolve("建议");
        await until(() => input()?.value === "建议", "retry failed");
        type("字".repeat(61));
        key("Enter");
        requireInBrowser(!renames.length, "silently truncated overlength title");
        type("我改的   标题");
        key("Enter");
        key("Enter");
        const rename = await until(() => renames[0], "edited title was not submitted");
        requireInBrowser(
            rename.title === "我改的 标题" &&
                rename.session.title === card.title &&
                renames.length === 1,
            "incorrect rename payload",
        );
        rename.reject(new Error("拒绝改名"));
        await until(() => input() && !confirm().disabled, "retry unavailable");
        requireInBrowser(input().value === "我改的   标题", "save failure discarded edits");
        confirm().focus();
        confirm().click();
        card.title = "我改的 标题";
        renames[1].resolve();
        await until(() => title() === card.title, "confirmed title did not render");
        requireInBrowser(root.activeElement === start(), "save lost focus");
        start().click();
        suggestions[3].resolve("保留的建议");
        await until(() => input()?.value === "保留的建议", "missing candidate");
        refresh({ title: "新标题" });
        await until(() => confirm()?.disabled, "external rename did not block overwrite");
        requireInBrowser(input().value === "保留的建议", "conflict discarded draft");
        cancel().click();
        await until(() => title() === card.title, "cancel restored a stale title");
        start().click();
        refresh({ accessId: "next" });
        await until(() => suggestions[4].signal.aborted, "revocation left a live request");
        suggestions[4].resolve("过期结果");
        await until(start, "replacement lacks control");
        available = false;
        refresh({ version: 4 });
        await until(() => !start(), "missing capability still visible");
        available = true;
        refresh({ titleFromPreview: true });
        await sleep(100);
        requireInBrowser(!start(), "temporary preview could be renamed");
        refresh({
            titleFromPreview: undefined,
            source: "cloud",
            cloudSource: "work",
            cloudManaged: true,
            canRename: true,
            accessId: "work",
        });
        await until(start, "missing Work action");
        start().click();
        suggestions[5].resolve("Work 建议");
        await until(() => input()?.value === "Work 建议", "Work suggestion missing");
        confirm().click();
        await until(() => title() === "Work 建议", "Work rename did not settle");
        requireInBrowser(
            cloud.length === 1 &&
                cloud[0].previousTitle === "新标题" &&
                renames.length === 2 &&
                !openings.length,
            "wrong save route or unexpected navigation",
        );
        start().click();
        suggestions[6].resolve("等候确认");
        await until(() => input()?.value === "等候确认", "second Work suggestion missing");
        confirm().click();
        await until(() => input()?.readOnly && !cancel().disabled, "pending title was not held");
        key("Enter");
        requireInBrowser(cloud.length === 2 && confirm().disabled, "pending title sent twice");
        refresh({ confirmedCloudTitle: undefined, canRename: true, sectionVersion: "changed" });
        await until(() => title() === "等候确认", "late Work confirmation missed");
        start().click();
        await until(input, "missing generation before empty suggestion");
        suggestions[7].resolve(null);
        await until(() => !input() && title() === card.title, "empty suggestion erased title");
        start().click();
        await until(input, "missing generation before rejection");
        suggestions[8].reject(new Error("生成失败"));
        await until(() => !input() && title() === card.title, "failed suggestion erased title");
        requireInBrowser(cloud.length === 2 && renames.length === 2, "failed suggestion saved");
        start().click();
        suggestions[9].resolve("允许重试");
        await until(() => input()?.value === "允许重试", "missing retry candidate");
        confirm().click();
        await until(() => input()?.readOnly && !cancel().disabled, "retry should wait for Work");
        refresh({
            title: "等候确认",
            confirmedCloudTitle: undefined,
            canRename: true,
            cloudWriteRetry: true,
        });
        await until(() => input()?.readOnly && !confirm().disabled, "retry not enabled");
        confirm().click();
        await until(() => title() === "允许重试", "retry did not settle");
        requireInBrowser(
            cloud.length === 4 &&
                cloud[3].title === cloud[2].title &&
                cloud[3].previousTitle === cloud[2].previousTitle,
            "Work retry changed the request",
        );
        start().click();
        await until(input, "missing draft before timeout");
        suggestions.at(-1).reject(new DOMException("signal timed out", "TimeoutError"));
        await until(() => !input() && find(".recent-reason"), "timeout lost its feedback");
        const error = find(".recent-bubble");
        requireInBrowser(error.textContent.includes(card.title), "title error omitted its card");
        requireInBrowser(
            error.textContent.includes("生成标题超时"),
            "title timeout lacked guidance",
        );
        refresh({ accessId: "new-visit" });
        await until(() => !find(".recent-bubble"), "retired card left its title error behind");
        start().click();
        await until(input, "missing draft before unmount");
    } finally {
        unmount();
    }
    requireInBrowser(suggestions.at(-1).signal.aborted, "unmount leaked a generation");
}
