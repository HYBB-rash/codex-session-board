import { createRequire } from "node:module";

const load = createRequire(import.meta.url);
const core = load("../src/i18n/core.ts");
const { chooseCommandLocale, installMessages } = load("../src/i18n/command/environment.ts");

core.setLocale(
    chooseCommandLocale(core, process.env, Intl.DateTimeFormat().resolvedOptions().locale),
);
export const installMessage = installMessages(core);

if (import.meta.main) {
    const key = process.argv[2];
    if (!Object.hasOwn(installMessage.catalog, key)) process.exitCode = 1;
    else console.error(installMessage(key));
}
