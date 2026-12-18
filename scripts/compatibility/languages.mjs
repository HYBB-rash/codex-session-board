import assert from "node:assert/strict";

export const localePolicy = "english-and-isolated-zh-catalog-v1";

export function language(phase) {
    return phase.endsWith("-zh")
        ? { locale: "zh-CN", localeFixture: "offline-native-catalog" }
        : { locale: "en-US" };
}

export function requiredCases(record, name) {
    if (!record.localePolicy) return [name];
    assert.equal(record.localePolicy, localePolicy);
    if (record.windows[name].status !== "pass") return [name];
    return [name, name.replace("-", "-zh-")];
}

export function requireLanguage(spec, phase) {
    const expected = language(phase);
    assert.equal(spec.locale, expected.locale, "wrong observed locale");
    assert.equal(spec.localeFixture, expected.localeFixture, "unexpected localization fixture");
}

export function interactions(continuity) {
    const modes = new Map();
    for (const { choice, keyboard } of continuity.visits) {
        if (!modes.has(choice)) modes.set(choice, { choice, keyboard: 0, mouse: 0 });
        modes.get(choice)[keyboard ? "keyboard" : "mouse"]++;
    }
    return [...modes.values()];
}
