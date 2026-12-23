import { fedoraWindowApis } from "../../dist/extensions/desktop/fedora-modules.js";
import { fedoraProfiles } from "../../dist/extensions/desktop/fedora-profiles.js";
import { fedoraBase } from "../../dist/extensions/desktop/fedora-renderers.js";

const extra = {
    "26.1215.41732": { mDkL: "YTrP" },
    "26.1218.51550": {
        GaA7: "J3me",
        mDkL: "lcmS",
        bGxe: "Siq2",
        HNP0: "PR1L",
        CG6G: "ZT0B",
        Kwur: "Qda0",
        VDGE: "FCmK",
    },
};

const fixtures = Object.fromEntries(
    Object.values(fedoraBase).map(({ renderer }) => [`app://-${renderer}`, { ids: {} }]),
);
for (const { renderer, version } of fedoraProfiles) {
    const api = fedoraWindowApis.get(version);
    if (!api) continue;
    const entry = `app://-${renderer}`;
    if (Object.hasOwn(fixtures, entry)) throw Error("Ambiguous fixture entry");
    const rename = version === "26.1218.51550" ? "wt" : "W";
    fixtures[entry] = { ...api, rename, ids: { ...api.ids, ...extra[version] } };
}

async function cachedModules(entries) {
    const scripts = document.querySelectorAll('script[type=module][src*="/assets/348410."]');
    if (scripts.length !== 1) throw Error("Missing or ambiguous fixture entry");
    const { src } = scripts[0];
    if (!Object.hasOwn(entries, src) || location.origin !== "app://-" || window !== window.top)
        throw Error("Unknown fixture entry");
    const { ids, countedSchedules, rename } = entries[src];
    const { m, c } = (await import(src)).__webpack_require__;
    function load(key) {
        const id = Object.hasOwn(ids, key) ? ids[key] : key;
        if (
            !Object.hasOwn(c, id) ||
            c[id]?.id !== id ||
            !Object.hasOwn(m, id) ||
            typeof m[id] !== "function"
        )
            throw Error(`Missing native fixture module ${key} (${id})`);
        return c[id].exports;
    }
    return Object.assign(load, { m, countedSchedules, rename });
}

export function cloudFixture(action, value = "undefined") {
    return `(async()=> (${action})(await (${cachedModules})(${JSON.stringify(fixtures)}),${value}))()`;
}
