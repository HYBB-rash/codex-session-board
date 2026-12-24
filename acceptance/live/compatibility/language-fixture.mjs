import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { record } from "./trial.mjs";

function isolatedCatalog(system) {
    if (
        window.top !== window ||
        location.origin !== "app://-" ||
        location.pathname !== "/index.html"
    )
        throw Error(
            `unexpected language fixture target: top=${window.top === window}, origin=${location.origin}, path=${location.pathname}`,
        );
    if (navigator.language !== system)
        throw Error(`unexpected browser locale ${navigator.language}`);
    function bootstrap(client) {
        const name = "72216192";
        const layer = () => client.getLayer(name, { disableExposureLog: true });
        const before = layer().details.reason;
        if (before !== "NoValues" || layer().get("enable_i18n", false))
            throw Error("refusing to replace an existing configuration");
        const { user } = client.getContext();
        const fingerprint = JSON.stringify(user);
        client.dataAdapter.setData(
            JSON.stringify({
                user,
                has_updates: true,
                time: Date.now(),
                dynamic_configs: {},
                feature_gates: {},
                layer_configs: {
                    [name]: {
                        name,
                        value: { enable_i18n: true },
                        rule_id: "fixture",
                        explicit_parameters: ["enable_i18n"],
                        secondary_exposures: [],
                        undelegated_secondary_exposures: [],
                    },
                },
                hash_used: "none",
            }),
        );
        const status = client.updateUserSync(user, { disableBackgroundCacheRefresh: true });
        return {
            before,
            source: layer().details.reason,
            enabled: layer().get("enable_i18n", false),
            success: status.success,
            sameUser: JSON.stringify(client.getContext().user) === fingerprint,
        };
    }
    return new Promise((resolve, reject) => {
        let client;
        function clear() {
            clearInterval(timer);
            clearTimeout(deadline);
            client?.off("values_updated", ready);
        }
        function ready() {
            if (client.loadingStatus !== "Ready") return;
            clear();
            try {
                resolve(bootstrap(client));
            } catch (error) {
                reject(error);
            }
        }
        const deadline = setTimeout(() => {
            clear();
            reject(Error("offline language fixture unavailable"));
        }, 12000);
        const timer = setInterval(() => {
            const first = window.__STATSIG__?.firstInstance;
            if (!first) return;
            if (typeof first.on !== "function" || typeof first.off !== "function") {
                clear();
                reject(Error("unsupported offline language fixture client"));
                return;
            }
            client = first;
            clearInterval(timer);
            client.on("values_updated", ready);
            ready();
        }, 20);
    });
}

export async function configureLocale(client) {
    const { locale, localeFixture } = JSON.parse(readFileSync("/case.json", "utf8"));
    assert.equal(locale ?? "en-US", process.env.APP_LOCALE);
    if (localeFixture === undefined) return;
    assert.equal(localeFixture, "offline-native-catalog");
    if (!process.env.LANGUAGE_PROBE) assert.equal(locale, "zh-CN");
    const system = process.env.SYSTEM_LOCALE;
    assert(["zh-CN", "en-US"].includes(system));
    assert.equal(process.env.HOME, "/home/tester");
    assert(
        Object.values(networkInterfaces())
            .flat()
            .every((item) => item.internal),
    );
    assert.deepEqual(JSON.parse(readFileSync("/home/tester/codex/auth.json", "utf8")), {
        auth_mode: "apikey",
        OPENAI_API_KEY: "offline-test-key-not-secret",
    });
    const proof = await client.call(isolatedCatalog, system);
    record("language-fixture", proof);
    assert(proof.sameUser && proof.success && proof.enabled);
}
