import { fedoraProfiles } from "../extensions/desktop/fedora-profiles.js";
import { consistentRenderer, fedoraBase } from "../extensions/desktop/fedora-renderers.js";
import { platformIssue, platformText } from "../i18n/command/platform.js";
import { rejectedBuild, rejectedVersion } from "./official/proof.js";

export const officialApp = "/usr/lib/chatgpt";
export const officialLauncher = `${officialApp}/codex-launcher`;
export const officialBinary = `${officialApp}/ChatGPT`;

export function officialPackage(version: string) {
    return `chatgpt-${version}-1.x86_64`;
}

export const rpmIdentityQuery =
    "%{NEVRA}\t%{RPMFORMAT}\t%{RSAHEADER:pgpsig}\t[%{OPENPGP:pgpsig}|]\t%{SHA256HEADER}\t%{PAYLOADSHA256}";

export function isOfficialRpm(name: string, signature: string): boolean {
    return (
        /^chatgpt-\d+\.\d+\.\d+-1\.x86_64$/.test(name) &&
        /^RSA\/SHA512, (?:[^\r\n|]+, )?Key ID 4a3b4a566c4660e4$/i.test(signature)
    );
}

export function rpmIdentity(header: string) {
    const [name, format, legacy, modern, headerSha256, payloadSha256, ...extra] =
        header.split("\t");
    if (extra.length || !name || !modern || !headerSha256 || !payloadSha256) return;
    const [signature, end, ...additional] = modern.split("|");
    if (!signature || end !== "" || additional.length || !isOfficialRpm(name, signature)) return;
    if (format === "4" ? legacy !== signature : format !== "6" || legacy !== "(none)") return;
    if (![headerSha256, payloadSha256].every((value) => /^[a-f0-9]{64}$/.test(value))) return;
    const approved = fedoraProfiles.filter((entry) => officialPackage(entry.version) === name);
    if (approved.length > 1) return;
    const entry = approved[0];
    if (
        entry &&
        (!consistentRenderer(entry, fedoraProfiles) ||
            headerSha256 !== entry.headerSha256 ||
            payloadSha256 !== entry.payloadSha256)
    )
        return;
    return { name, signature, headerSha256, payloadSha256 };
}

const binary261209 = "2791301b7123bc2a787215938aaedc4155074f452776988813326a2485c4e250";

const builds = [
    {
        version: "26.1209.21633",
        binarySha256: binary261209,
        archiveSha256: "2f513b0d51c3e036e17a65f789f0fa2e684846bace0ffe52943f76e3af618fb3",
        backendSha256: "9c63c07ba91a93d5b428fde9bdc50eba7afcef8b8aab0b2e563e83937a75d292",
        rendererSha256: fedoraBase["26.1209.21633"].rendererSha256,
    },
    {
        version: "26.1209.22210",
        binarySha256: binary261209,
        archiveSha256: "dd00c70ed5810c5db4baa465878e5198cf13e6ec705e24cb5340ebb01e36b3e2",
        backendSha256: "601d7a778446c76f8d1df3521d5a72b4a302fd758785f07d533e6ae185230b40",
        rendererSha256: fedoraBase["26.1209.22210"].rendererSha256,
    },
    {
        version: "26.1209.32027",
        binarySha256: binary261209,
        archiveSha256: "69499c005e77e8efc2ec35df526b9790c0c545407a5aa0ebb895a4ce57bbdd52",
        backendSha256: "09896056e5ecc23fa753f5bc300cdde6bf0226f5d09aa2fe9f3e7271bfc72d5e",
        rendererSha256: fedoraBase["26.1209.32027"].rendererSha256,
    },
    {
        version: "26.1212.21740",
        binarySha256: "a021c951fbd9fa31d439b4263b34ec1af85345b3dc07f77d3e04d3865c8f11b1",
        archiveSha256: "24cee67e9dd50d988ffcacc125235b5468b38d332c50301232ecd493ef4759bb",
        backendSha256: "1b3cd8e23f19a678b9c8b42b8e78fd9b81c723f9774d4f5f4979e26aaae15854",
        rendererSha256: fedoraBase["26.1212.21740"].rendererSha256,
    },
] as const;

export const fedoraVersions = [...builds, ...fedoraProfiles].map(({ version }) => version);

const unknownRpm = Symbol("unknown rpm");

export function isUnknownRpm(error: unknown, version: string) {
    return error instanceof Error && unknownRpm in error && rejectedVersion(error) === version;
}

export function requireCompatibleBuild(version: string) {
    const build = builds.find((candidate) => candidate.version === version);
    const profiles = fedoraProfiles.filter((entry) => entry.version === version);
    if (profiles.length > 1 || (build && profiles.length)) throw platformIssue("fedoraBuild");
    const profile = profiles[0];
    if (profile) {
        if (!consistentRenderer(profile, fedoraProfiles)) throw platformIssue("fedoraRenderer");
        const { binarySha256, launcherSha256, backendSha256, archiveSha256, rendererSha256 } =
            profile;
        return {
            version,
            binarySha256,
            launcherSha256,
            backendSha256,
            archiveSha256,
            rendererSha256,
        };
    }
    if (!build)
        throw Object.assign(rejectedBuild(version, platformText("fedoraUnknown", { version })), {
            [unknownRpm]: true,
        });
    return {
        ...build,
        launcherSha256: "8f983245c6c07070e2cdc480be50ec239e0f18ee36069126649d0692595c86ad",
    };
}
