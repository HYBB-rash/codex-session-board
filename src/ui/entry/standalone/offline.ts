import { browserLocale, languageKey, readLanguage } from "../../../i18n/browser.js";
import { getLocale, setLocale } from "../../../i18n/core.js";
import { standalone } from "../../../i18n/standalone.js";

function update() {
    setLocale(browserLocale(readLanguage()));
    document.body.lang = getLocale();
    document.title = standalone("title");
    for (const id of ["offline", "open", "unconfirmed", "reconnect"] as const) {
        const element = document.getElementById(id);
        if (element) element.textContent = standalone(id);
    }
}
update();
window.addEventListener("languagechange", update);
window.addEventListener("storage", ({ key }) => {
    if (key === languageKey || key === null) update();
});
