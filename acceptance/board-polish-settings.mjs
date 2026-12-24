export async function polishSettings(mount) {
    const root = document.querySelector("main").attachShadow({ mode: "open" });
    const find = (selector) => root.querySelector(selector);
    const model = () => find("#polish-model");
    const toggle = () => find("#polish-dialog input[type=checkbox]");
    const dialog = () => find("#polish-dialog");
    const calls = [];
    const accountA = "a".repeat(64);
    const accountB = "b".repeat(64);
    const board = (scope) =>
        mount(
            root,
            async () => ({
                accountScope: scope,
                states: { review: "待审阅" },
                sessions: [{ ...initialCard(), accountScope: scope }],
                health: { connected: true },
                projectCatalog: { loaded: true, items: [] },
            }),
            {
                close() {},
                conversation: { open() {}, close() {} },
                polishModels(account, signal) {
                    const deferred = Promise.withResolvers();
                    calls.push({ account, signal, ...deferred });
                    return deferred.promise;
                },
            },
        );
    const preference = `codex-enhancer:sticky-polish:${accountA}`;
    async function switchLanguage(locale, heading) {
        const active = dialog();
        const selected = model().dataset.value;
        const original = localStorage.getItem(preference);
        const pending = calls.at(-1);
        document.documentElement.lang = locale;
        await until(
            () => find(".board-page").lang === locale,
            "model dialog did not switch language",
        );
        requireInBrowser(
            active === dialog() &&
                active.open &&
                selected === model().dataset.value &&
                original === localStorage.getItem(preference) &&
                pending === calls.at(-1) &&
                !pending.signal.aborted,
            "language change reset the model dialog or repeated its request",
        );
        requireInBrowser(
            find("#polish-heading").textContent === heading,
            "untranslated dictation heading",
        );
    }
    let stop = board(accountA);
    const open = async () => {
        const button = await until(() => find("#polish-settings"), "missing settings");
        button.click();
        await until(() => dialog().open, "dialog missing");
    };
    async function done() {
        find("#polish-dialog button[type=submit]").click();
        await until(() => !dialog().open, "settings did not close");
        await sleep(50);
    }
    const chosen = (id) => model()?.dataset.value === id;
    try {
        await until(() => find("#polish-settings"), "missing trigger");
        requireInBrowser(!calls.length, "loaded models without asking");
        await open();
        requireInBrowser(
            toggle().checked && calls[0]?.account === accountA && model().disabled,
            "default settings or loading",
        );
        await switchLanguage("en-US", "Sticky note dictation");
        requireInBrowser(
            model().textContent.includes("Use the default model"),
            "default model was not localized",
        );
        calls[0].resolve([{ id: "quick", name: "低延迟" }]);
        await until(() => !model().disabled && chosen("default"), "models unavailable");
        chooseOption(model(), "model:quick");
        await until(() => chosen("model:quick"), "selection failed");
        await switchLanguage("zh-CN", "便利贴听写");
        requireInBrowser(model().textContent.includes("低延迟"), "model display name changed");
        await done();
        stop();
        stop = board(accountA);
        await open();
        calls[1].resolve([]);
        await until(
            () => !model().disabled && chosen("model:quick"),
            "missing model was forgotten",
        );
        requireInBrowser(
            find("#polish-dialog [data-issue=unavailable]"),
            "missing failure feedback",
        );
        await switchLanguage("en-US", "Sticky note dictation");
        requireInBrowser(
            find("#polish-dialog [role=status]").textContent.includes("unavailable"),
            "model warning did not change language",
        );
        chooseOption(model(), "default");
        toggle().click();
        await until(() => !toggle().checked && model().disabled, "cannot turn off");
        await done();
        await open();
        requireInBrowser(
            !toggle().checked && calls.length === 2,
            "disabled account fetched models",
        );
        toggle().click();
        await until(() => calls.length === 3, "reenable missing");
        await done();
        requireInBrowser(calls[2].signal.aborted, "close left model request active");
        await open();
        toggle().click();
        await until(() => calls[3]?.signal.aborted, "disable left model request active");
        stop();
        stop = board(accountB);
        await open();
        calls[2].resolve([{ id: "late", name: "旧窗口" }]);
        calls[4].reject(new Error("不可用"));
        await until(
            () => !model().disabled && chosen("default"),
            "new account inherited another preference",
        );
        requireInBrowser(
            calls[4].account === accountB &&
                !dialog().textContent.includes("旧窗口") &&
                find("#polish-dialog [data-issue=loadFailed]"),
            "stale choices or no failure feedback",
        );
    } finally {
        stop();
    }
}
