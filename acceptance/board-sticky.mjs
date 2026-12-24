export async function stickyBoard(mount, session) {
    const panel = document.querySelector("main");
    panel.style.height = "950px";
    const writes = [];
    const request = async (path, body) => {
        if (path === "/api/sessions")
            return {
                accountScope: session.accountScope,
                states: { review: "待审阅", deferred: "待处理", in_progress: "进行中" },
                sessions: [structuredClone(session)],
                health: { connected: true },
                projectCatalog: { loaded: true, items: [] },
            };
        if (path === "/api/state") {
            const pending = Promise.withResolvers();
            writes.push({ ...pending, body: structuredClone(body) });
            return pending.promise;
        }
        return {};
    };
    const openings = [];
    const unmount = mount(panel, request, () => {}, {
        open: () => openings.push("open"),
        close() {},
    });
    const root = panel.firstElementChild.shadowRoot;
    const find = (selector) => root.querySelector(selector);
    const card = () => find("article.card");
    const sticky = () => find('[data-action="edit-defer-reason"]');
    const dialog = () => find("#editor[open]");
    const confirm = () => find("#editor #save").click();
    const cancel = () => find("#editor #cancel").click();
    const close = () =>
        until(() => {
            for (const animation of dialog()?.getAnimations() ?? []) animation.finish();
            return !dialog();
        }, "editor stayed open");
    function set(input, text) {
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    async function language(locale) {
        const key = "codex-enhancer.language";
        localStorage.setItem(key, locale);
        window.dispatchEvent(new StorageEvent("storage", { key }));
        await until(
            () => find(".board-page").lang === locale,
            "external preference did not reach the editor",
        );
    }
    async function lift() {
        (await until(() => sticky() && !sticky().disabled && sticky(), "missing sticky")).click();
        return until(() => find("#editor[open] #defer-reason"), "sticky did not open");
    }
    function change(fields) {
        session.version++;
        session.sectionVersion = "rev" + session.version;
        Object.assign(session, fields);
        return { ok: true, session: structuredClone(session) };
    }
    function refresh() {
        find("#refresh").click();
    }
    await until(card, "missing deferred card");
    return {
        unmount,
        root,
        find,
        card,
        sticky,
        dialog,
        confirm,
        cancel,
        close,
        set,
        lift,
        change,
        language,
        writes,
        refresh,
        openings,
    };
}

export async function stickyEdits(mount) {
    const card = {
        ...initialCard(),
        accountScope: "a".repeat(64),
        state: "deferred",
        deferReason: "等确认",
        canDefer: true,
    };
    const key = "card-note:" + JSON.stringify([card.accountScope, card.hostId, card.threadId]);
    sessionStorage.setItem(key, "未提交备注");
    localStorage.setItem("codex-enhancer.language", "zh-CN");
    const view = await stickyBoard(mount, card);
    const { find, sticky, lift, dialog, confirm, close, cancel, writes, set } = view;
    const paper = () => sticky().closest(".sticky-paper");
    async function checkNoteLanguages(note) {
        note.setSelectionRange(1, 3);
        const heading = find("#editor-heading");
        const notice = find("#notice");
        for (const [locale, title, button, guidance] of [
            ["en-US", "Edit note", "Save note", "Your unsaved note was restored."],
            ["zh-CN", "编辑备注", "保存备注", "已恢复上次未保存的备注"],
        ]) {
            await view.language(locale);
            requireInBrowser(
                view.root.activeElement === note &&
                    note.value === "只改备注" &&
                    note.selectionStart === 1 &&
                    note.selectionEnd === 3 &&
                    sessionStorage.getItem(key) === note.value &&
                    !writes.length &&
                    notice.dataset.notice === "restoredNote",
                "editor lost an unsaved note, its selection or its restored status",
            );
            requireInBrowser(
                heading.textContent === title &&
                    find("#save").textContent.trim() === button &&
                    notice.textContent.includes(guidance),
                "editing instructions did not follow the language",
            );
        }
    }
    async function switchLanguages(editing, tone) {
        editing.setSelectionRange(1, 2);
        const prompt = editing.placeholder;
        const choices = localStorage.getItem("enhancer:sticky-prompts:v1");
        for (const locale of ["en-US", "zh-CN"]) {
            await view.language(locale);
            const label =
                locale === "zh-CN"
                    ? "编辑搁置原因 · " + card.title
                    : "Edit reason for deferring " + card.title;
            requireInBrowser(dialog().ariaLabel === label, "untranslated dialog title");
            requireInBrowser(
                view.root.activeElement === editing &&
                    editing.value === "待取消" &&
                    editing.selectionStart === 1 &&
                    editing.selectionEnd === 2 &&
                    !writes.length &&
                    paper().dataset.tone === tone &&
                    localStorage.getItem("enhancer:sticky-prompts:v1") === choices,
                "changing language changed a draft or prompted a write",
            );
            requireInBrowser(
                locale === "zh-CN"
                    ? editing.placeholder === prompt
                    : editing.placeholder !== prompt &&
                          !/\p{Script=Han}/u.test(editing.placeholder),
                "a sticky reminder was not translated in place",
            );
        }
    }
    try {
        requireInBrowser(
            paper() === view.card().firstElementChild &&
                paper().classList.contains("sticky-strip") &&
                !find('[data-action="adjust"]') &&
                !/[⋯…]|调整/.test(view.card().textContent),
            "card retained generic controls",
        );
        const tone = paper().dataset.tone;
        const initial = await lift();
        requireInBrowser(
            view.root.activeElement === initial &&
                initial.value === card.deferReason &&
                dialog().querySelector(".sticky-sheet").dataset.tone === tone &&
                paper().hasAttribute("data-lifted") &&
                !dialog().querySelector("#state,#note,#cloud-title"),
            "sticky included unrelated fields or lost the source tone",
        );
        confirm();
        await close();
        const editing = await lift();
        set(editing, "待取消");
        await switchLanguages(editing, tone);
        dialog().requestClose();
        await until(() => find(".sticky-message"), "escape lost a dirty draft");
        cancel();
        await close();
        requireInBrowser(
            !writes.length && sticky().textContent.trim() === "等确认",
            "cancel or noop wrote",
        );
        function showsReason(text, hint) {
            const button = sticky();
            if (text) return paper().matches(".sticky-strip") && button.textContent.trim() === text;
            return (
                button.matches(".sticky-strip .sticky-note.sticky-empty:enabled") &&
                paper() === view.card().firstElementChild &&
                button.textContent === hint &&
                button.ariaLabel.includes(card.title) &&
                button.ariaLabel.includes(button.title)
            );
        }
        for (const text of ["核对后再发", "", "补写原因"]) {
            const input = await lift();
            requireInBrowser(
                input.value === (card.deferReason ?? "") &&
                    input.placeholder.trim() &&
                    (card.deferReason || sticky().textContent === input.placeholder),
                "editor lost current reason",
            );
            set(input, "  " + text + "  ");
            confirm();
            dialog().querySelector("form").requestSubmit();
            const write = await until(() => writes[0], "missing reason edit");
            dialog().requestClose();
            requireInBrowser(
                dialog()?.ariaBusy === "true" &&
                    writes.length === 1 &&
                    write.body.intent === "edit-defer-reason" &&
                    write.body.deferReason === text &&
                    write.body.version === card.version &&
                    write.body.sectionVersion === card.sectionVersion &&
                    !["note", "state", "cloudState"].some((key) => Object.hasOwn(write.body, key)),
                "reason edit issued an unrelated action or duplicated a request",
            );
            write.resolve(view.change({ deferReason: text || null }));
            await close();
            writes.shift();
            requireInBrowser(
                paper().dataset.tone === tone &&
                    !paper().hasAttribute("data-lifted") &&
                    showsReason(text, input.placeholder) &&
                    view.root.activeElement === sticky() &&
                    sessionStorage.getItem(key) === "未提交备注",
                "success lost the tone, focus, empty affordance or independent draft",
            );
        }
        find('[data-action="edit-note"]').click();
        const note = await until(() => find("#editor[open] #note"), "note did not open");
        requireInBrowser(
            note.value === "未提交备注" && !find("#state,#defer-reason"),
            "note opened placement fields",
        );
        set(note, "只改备注");
        await checkNoteLanguages(note);
        confirm();
        const update = await until(() => writes[0], "note not submitted");
        requireInBrowser(
            update.body.intent === "save-note" &&
                !Object.hasOwn(update.body, "deferReason") &&
                !Object.hasOwn(update.body, "state") &&
                update.body.note === "只改备注",
            "note updated placement",
        );
        update.resolve(view.change({ note: "只改备注" }));
        await close();
        requireInBrowser(
            sticky().textContent === "补写原因" && !view.openings.length,
            "note disturbed sticky or opened conversation",
        );
    } finally {
        view.unmount();
    }
}

export async function stickyRecovery(mount) {
    const card = {
        ...initialCard(),
        accessId: "one",
        accountScope: "b".repeat(64),
        state: "deferred",
        deferReason: "原原因",
    };
    const view = await stickyBoard(mount, card);
    const { find, confirm, close, cancel, writes, set, lift, refresh } = view;
    try {
        const input = await lift();
        set(input, "仍在编辑");
        confirm();
        (await until(() => writes[0], "save missing")).reject(Error("未写入"));
        await until(
            () => find(".sticky-message")?.textContent.includes("未写入"),
            "save error missing",
        );
        requireInBrowser(
            input.value === "仍在编辑" && !input.readOnly && view.sticky().textContent === "原原因",
            "write failure lost text",
        );
        confirm();
        const missing = await until(() => writes[1], "retry missing");
        missing.resolve({ ok: true });
        await until(() => !input.readOnly, "invalid receipt blocked another attempt");
        await view.language("en-US");
        requireInBrowser(
            find(".sticky-message")?.textContent.includes("valid card") &&
                input.value === "仍在编辑" &&
                !input.readOnly &&
                writes.length === 2,
            "invalid receipt did not retain its draft and update its message",
        );
        confirm();
        const pending = await until(() => writes[2], "retry after invalid receipt missing");
        view.change({ deferReason: "仍在编辑" });
        pending.reject(Error("回执断开"));
        await close();
        requireInBrowser(
            view.sticky().textContent === "仍在编辑",
            "readback ignored a confirmed edit",
        );
        set(await lift(), "保留草稿");
        card.accessId = "two";
        refresh();
        await close();
        const resumed = await lift();
        requireInBrowser(resumed.value === "保留草稿", "same session lost its interrupted draft");
        view.change({ state: "in_progress", deferReason: null, automaticState: "in_progress" });
        refresh();
        await until(
            () => !view.sticky() && find("#editor #save")?.disabled,
            "stale deferral stayed writable",
        );
        confirm();
        requireInBrowser(
            writes.length === 3 && resumed.readOnly && resumed.value === "保留草稿",
            "new turn lost text or allowed stale write",
        );
        cancel();
        await close();
    } finally {
        view.unmount();
    }
}

export async function stickyWork(mount) {
    const card = {
        ...initialCard(),
        accountScope: "c".repeat(64),
        source: "cloud",
        cloudSource: "work",
        cloudManaged: true,
        manual: true,
        note: "",
        state: "deferred",
        deferReason: "等回信",
    };
    const view = await stickyBoard(mount, card);
    const { find, refresh, set, confirm, close, writes } = view;
    const badge = () => find('[data-action="resume-automatic"]');
    try {
        requireInBrowser(
            !badge() && !find('[data-action="rename"],[data-command="rename"]'),
            "offered unverifiable Work actions",
        );
        const more = find('.card [data-action="card-more"]:enabled');
        requireInBrowser(
            more &&
                !find('[data-action="edit-note"],.note-add,.note-preview') &&
                !view.card().textContent.includes("＋ 添加备注"),
            "blank note occupied the card or lost its menu",
        );
        more.focus();
        await until(
            () => view.root.activeElement === more && more.checkVisibility({ checkOpacity: true }),
            "keyboard did not reveal card actions",
        );
        more.click();
        const add = await until(
            () => find('.dropdown-panel:popover-open [data-command="edit-note"]:enabled'),
            "missing add note command",
        );
        requireInBrowser(add.textContent === "添加备注", "blank note offered an edit command");
        add.click();
        const note = await until(() => find("#editor[open] #note"), "note field missing");
        set(note, "Work 备注");
        confirm();
        const first = await until(() => writes[0], "note request missing");
        requireInBrowser(first.body.intent === "save-note", "note moved Work");
        first.resolve(view.change({ note: "Work 备注" }));
        await close();
        set(await view.lift(), "稍后处理");
        confirm();
        const edit = await until(() => writes[1], "Work edit missing");
        requireInBrowser(
            edit.body.sectionVersion === card.sectionVersion &&
                edit.body.intent === "edit-defer-reason",
            "lost section revision or repeated Work placement",
        );
        edit.resolve(view.change({ deferReason: "稍后处理" }));
        await close();
        card.cloudExecution = "review";
        refresh();
        (await until(badge, "no manual indicator for verified Work")).click();
        const resume = await until(() => writes[2], "automatic resume not submitted");
        requireInBrowser(
            resume.body.intent === "resume-automatic" &&
                !Object.hasOwn(resume.body, "note") &&
                !Object.hasOwn(resume.body, "deferReason"),
            "bad Work resume",
        );
        requireInBrowser(
            view.sticky()?.textContent === "稍后处理",
            "pending resume erased the sticky",
        );
        view.change({ manual: false, state: "review", deferReason: null });
        resume.reject(new Error("已保存但回执断开"));
        await until(
            () => !badge() && !view.sticky() && find("#column-review .card"),
            "manual controls survived automatic resume",
        );
        await until(() => find('[data-action="edit-note"]:enabled'), "resume did not settle");
        requireInBrowser(
            !find("#feedback").textContent.includes("回执断开"),
            "lost receipt misreported a confirmed automatic placement",
        );
        requireInBrowser(
            !view.openings.length && view.card().textContent.includes("Work 备注"),
            "resume activated the card or lost note",
        );
    } finally {
        view.unmount();
    }
}
