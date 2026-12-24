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
            if (cloud.length === 2 || cloud.length === 3 || card.titleMissing) {
                card.confirmedCloudTitle = card.titleMissing ? null : card.title;
                delete card.titleMissing;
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
    async function changeLanguage(locale) {
        const field = input();
        const selection = field && [field.value, field.selectionStart, field.selectionEnd];
        const requests = [suggestions.length, renames.length, cloud.length];
        const focused = root.activeElement;
        document.documentElement.lang = locale;
        await until(() => find(".board-page").lang === locale, "title language unchanged");
        requireInBrowser(
            field === input() &&
                focused === root.activeElement &&
                (!field ||
                    (selection[0] === field.value &&
                        selection[1] === field.selectionStart &&
                        selection[2] === field.selectionEnd)) &&
                requests[0] === suggestions.length &&
                requests[1] === renames.length &&
                requests[2] === cloud.length,
            "language change replaced a title draft, lost focus or repeated a request",
        );
    }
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
    async function verifyMissingTitle() {
        const missing = "未命名会话";
        refresh({
            title: missing,
            titleMissing: true,
            canRename: false,
            cloudWriteRetry: undefined,
        });
        await until(() => !start(), "old title controls stayed active");
        refresh({ canRename: true });
        await until(start, "an unnamed Work conversation lost its title action");
        start().click();
        await until(input, "missing title editor");
        suggestions.at(-1).resolve(missing);
        await until(() => input()?.value === missing, "missing literal suggestion");
        confirm().click();
        await until(
            () => cloud.length === 5 && input()?.readOnly && !cancel().disabled,
            "placeholder falsely acknowledged a literal rename",
        );
        await changeLanguage("zh-CN");
        requireInBrowser(
            input()?.readOnly && cloud[4].title === missing,
            "same-name write changed during localization",
        );
        refresh({ confirmedCloudTitle: undefined, canRename: true });
        await until(() => !input() && start(), "literal title readback did not close the draft");
        await changeLanguage("en-US");
        requireInBrowser(
            title() === missing && cloud.length === 5,
            "explicit user title was translated or submitted twice",
        );
    }
    try {
        await until(start, "missing AI title action");
        requireInBrowser(!suggestions.length, "AI was called before a click");
        start().click();
        await until(input, "missing progress");
        requireInBrowser(input().readOnly && confirm().disabled, "generation was editable");
        await changeLanguage("en-US");
        requireInBrowser(
            input().ariaLabel === "Generating title" &&
                input().readOnly &&
                !suggestions[0].signal.aborted &&
                cancel().title === "Cancel title edit (Esc)",
            "generation did not stay active in English",
        );
        suggestions[0].resolve("🎯｜识别主线");
        await until(() => input()?.value === "🎯｜识别主线", "suggestion not offered");
        requireInBrowser(
            root.activeElement === input() && !renames.length,
            "premature save or focus lost",
        );
        await changeLanguage("zh-CN");
        requireInBrowser(input().ariaLabel === "编辑建议标题", "missing Chinese draft label");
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
        const limit = await until(
            () => find('[data-card-title-editor] [data-issue="tooLong"]'),
            "missing title length validation",
        );
        input().setSelectionRange(3, 9);
        await changeLanguage("en-US");
        key("Enter");
        requireInBrowser(
            confirm().disabled && limit.textContent.includes("60 characters") && !renames.length,
            "language change bypassed the title limit",
        );
        type("我改的   标题");
        await until(() => !confirm().disabled, "a shortened title is still blocked");
        key("Enter");
        key("Enter");
        const rename = await until(() => renames[0], "edited title was not submitted");
        requireInBrowser(
            rename.title === "我改的 标题" &&
                rename.session.title === card.title &&
                renames.length === 1,
            "incorrect rename payload",
        );
        await changeLanguage("zh-CN");
        requireInBrowser(confirm().disabled && input().readOnly, "interrupted save");
        rename.reject(new Error("拒绝改名"));
        await until(() => input() && !confirm().disabled, "retry unavailable");
        requireInBrowser(input().value === "我改的   标题", "save failure discarded edits");
        await changeLanguage("en-US");
        requireInBrowser(
            find("[data-card-title-editor] .notice").textContent === "拒绝改名",
            "original error was overwritten",
        );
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
        await verifyMissingTitle();
        start().click();
        await until(input, "missing draft before timeout");
        await changeLanguage("zh-CN");
        suggestions.at(-1).reject(new DOMException("signal timed out", "TimeoutError"));
        await until(() => !input() && find(".recent-reason"), "timeout lost its feedback");
        const error = find(".recent-bubble");
        requireInBrowser(error.textContent.includes(card.title), "title error omitted its card");
        requireInBrowser(
            error.textContent.includes("生成标题超时"),
            "title timeout lacked guidance",
        );
        await changeLanguage("en-US");
        requireInBrowser(
            error.isConnected &&
                error.textContent.includes("Title generation timed out") &&
                error.textContent.includes(card.title),
            "existing title timeout did not update",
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
