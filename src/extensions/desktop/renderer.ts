import { desktopAdapterIssue } from "../../i18n/wire/desktopAdapter.js";
import { fedora51550, fedoraWindowApis } from "./fedora-modules.js";
import { fedoraProfiles } from "./fedora-profiles.js";
import { consistentRenderer, fedoraBase } from "./fedora-renderers.js";

import type { DesktopModules } from "./native-modules.js";

const windowsStoreBuild = "26.1212.2500.0";
const fedoraBuild = "26.1212.21740";
const windowRpcBuilds = new Map<string, string>([
    ...Object.entries(fedoraBase).map(([version, entry]) => [entry.renderer, version] as const),
    ["/assets/348410.05d7693a3f.js", windowsStoreBuild],
    ["/assets/348410.ea3d945f39.js", "26.1209.41427"],
]);
const rendererBuilds = new Map([
    ...windowRpcBuilds,
    ["/assets/348410.beb5f48e0d.js", "26.1204.51411"],
    ["/assets/348410.72fffc68ce.js", "26.1201.41126"],
    ["/assets/348410.e9ea667b94.js", "26.1123.101703"],
]);

export const fedoraEntries: readonly string[] = [
    ...new Set(
        fedoraProfiles
            .filter(
                (profile) =>
                    !rendererBuilds.has(profile.renderer) &&
                    consistentRenderer(profile, fedoraProfiles),
            )
            .map((profile) => profile.renderer),
    ),
];

export const fedoraWindowBindings = Object.fromEntries(
    fedoraEntries.flatMap((entry) => {
        const profiles = fedoraProfiles.filter((profile) => profile.renderer === entry);
        const api =
            profiles.length === 1 && profiles[0] && fedoraWindowApis.get(profiles[0].version);
        return api ? [[entry, api] as const] : [];
    }),
);

export function desktopModulesForBuild(loader: DesktopModules, build: string): DesktopModules {
    if (build !== "26.1218.51550") return loader;
    return Object.assign((id: string) => loader(id), {
        ids: fedora51550,
        m: loader.m,
        c: loader.c ?? {},
    });
}

function match(script: HTMLScriptElement) {
    const { origin, pathname, hash, search } = new URL(script.src);
    if (origin !== location.origin) return undefined;
    const build = rendererBuilds.get(pathname);
    const profiles = fedoraProfiles.filter((profile) => profile.renderer === pathname);
    if (!build && !profiles.length) return undefined;
    if (
        hash ||
        search ||
        profiles.some((row) => !consistentRenderer(row, fedoraProfiles)) ||
        (build && profiles.length && !Object.hasOwn(fedoraBase, build))
    )
        return { state: "ambiguous" as const };
    const profile = build ? undefined : profiles[0];
    if (profile && (window !== window.top || location.origin !== "app://-"))
        return { state: "ambiguous" as const };
    const binding =
        profile && profiles.length > 1
            ? `renderer:${profile.rendererSha256}`
            : (profile?.version ?? build);
    return { state: "recognized" as const, script, build: binding, profile };
}

function currentRenderer() {
    const matches = [...document.querySelectorAll<HTMLScriptElement>("script[type=module][src]")]
        .map(match)
        .filter((x) => x !== undefined);
    if (matches.length > 1) return { state: "ambiguous" as const };
    return matches[0];
}

export function recognizedEntry() {
    const renderer = currentRenderer();
    if (renderer?.state === "ambiguous") throw new Error(desktopAdapterIssue.ambiguous);
    return renderer?.script;
}

export function sidebarBuild() {
    const renderer = currentRenderer();
    if (renderer?.state === "ambiguous") return "ambiguous-renderer";
    if (renderer?.profile && window.__officialPlatform !== "linux") return "ambiguous-renderer";
    const build = renderer?.build;
    if (build === fedoraBuild && window.__officialPlatform !== "linux") return "legacy";
    return build === windowsStoreBuild ? "legacy" : (build ?? "legacy");
}

export function usesWindowRpc() {
    const renderer = currentRenderer();
    if (renderer?.state !== "recognized" || !renderer.build) return false;
    if (renderer.profile) return window.__officialPlatform === "linux";
    const { build } = renderer;
    if (build === fedoraBuild) return window.__officialPlatform === "linux";
    if (build === windowsStoreBuild) return window.__officialPlatform === "win32";
    return [...windowRpcBuilds.values()].includes(build);
}
