import { win32 } from "node:path";
import { platformText } from "../../i18n/command/platform.js";
import { sha256File } from "../file-hash.js";
import { buildVerifier } from "./host-integrity.js";
import { launcherFault, rejectedBuild } from "./proof.js";

export interface WindowsRegistration {
    name: string;
    family: string;
    publisher: string;
    signature: string;
    status: string;
    development: boolean;
    architecture: string;
    version: string;
    appDir: string;
    alias: string | null;
    dataDir: string;
}

const verify = buildVerifier();
export const windowsProfile = String.raw`Codex\web\Codex`;
export const windowsFamily = "OpenAI.Codex_2p2nqsd0c76g0";
const releases = [
    {
        version: "26.1120.6357.0",
        fingerprints: [
            [
                "AppxManifest.xml",
                "bed3e533fb17f93b2116edb5953aeedf6bb36d649092df75b3d4b50a416b0887",
            ],
            [
                "AppxSignature.p7x",
                "51918b592c7184412c008b9cc792caa31254cabf51c73d82cd5130f501d14f87",
            ],
            ["app/ChatGPT.exe", "3faf2e19ac473cffee6b2b27199bd922b5aedeb3c9f5b7c73f2f488f3824bbb3"],
            [
                "app/resources/app.asar",
                "c524092e7df40f372081771fe2afe1b2fdf4920c6df014c5432b4517a5330ba0",
            ],
            [
                "app/resources/codex.exe",
                "2a1ec3f1dd463fd30224be4c0c67d3fe83d3d863a3d7539ccad366952436d2aa",
            ],
        ],
    },
    {
        version: "26.1212.2500.0",
        fingerprints: [
            [
                "AppxManifest.xml",
                "842cb6d72cb320a8de1921740f46a1a3adcaf4e552827e08c0f72a722a60cf05",
            ],
            [
                "AppxSignature.p7x",
                "2cc228c45d2e8c210b3c13915383eb1d404c6940c0674e293e11b9eb8a122a61",
            ],
            ["app/ChatGPT.exe", "03813c47c06889ad011d1f388a33dc16aa9b1013230a440cba0f3258e1575bd9"],
            [
                "app/resources/app.asar",
                "1624e6648e2c1101286bb260797bcf1c6f7253da3313234d5b221474b0e01608",
            ],
            [
                "app/resources/codex.exe",
                "936f05bae8f0ec31aa43ca681b6fa026ee1a5ed89feff92b106a7b91a1650dee",
            ],
            [
                "app/resources/webview.asar",
                "825a89cdfadfcff02b55afcb20c02e34811df5fae83bcd4024f3335b729c9b13",
            ],
        ],
    },
] as const;

export const windowsVersions = releases.map(({ version }) => version);

export const registrationProbe = String.raw`
$packages = @(Get-AppxPackage -Name OpenAI.Codex -PackageTypeFilter Main)
$registration = $null
if ($packages.Count -eq 1) {
    $package = $packages[0]
    $aliasPath = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Microsoft\WindowsApps\chatgpt-desktop.exe'
    $activeAlias = $null
    if (Test-Path -LiteralPath $aliasPath -PathType Leaf) { $activeAlias = $aliasPath }
    $registration = @{
        name = $package.PackageFullName
        family = $package.PackageFamilyName
        publisher = $package.Publisher
        signature = [string]$package.SignatureKind
        status = [string]$package.Status
        development = $package.IsDevelopmentMode
        architecture = [string]$package.Architecture
        version = [string]$package.Version
        appDir = $package.InstallLocation
        alias = $activeAlias
        dataDir = Join-Path ([Environment]::GetFolderPath('ApplicationData')) '${windowsProfile}'
    }
}`;

function registeredRelease(pkg: WindowsRegistration) {
    const release = releases.find((candidate) => candidate.version === pkg.version);
    if (!release) return;
    const packageName = `OpenAI.Codex_${release.version}_x64__2p2nqsd0c76g0` as const;
    if (
        pkg.name === packageName &&
        pkg.family === windowsFamily &&
        pkg.publisher === "CN=50BDFD77-8903-4850-9FFE-6E8522F64D5B" &&
        pkg.signature === "Store" &&
        pkg.status === "Ok" &&
        pkg.development === false &&
        pkg.architecture.toLowerCase() === "x64" &&
        /^[a-z]:\\(?:Program Files\\)?WindowsApps$/i.test(win32.dirname(pkg.appDir)) &&
        win32.normalize(pkg.appDir) === pkg.appDir &&
        win32.basename(pkg.appDir) === packageName &&
        win32.normalize(pkg.dataDir) === pkg.dataDir &&
        pkg.dataDir.endsWith(`\\${windowsProfile}`)
    )
        return { packageName, fingerprints: release.fingerprints };
    return undefined;
}

export function supportedWindowsPackage(registration: WindowsRegistration) {
    return registeredRelease(registration) !== undefined;
}

export function windowsBuild(registration: WindowsRegistration | null) {
    const release = registration && registeredRelease(registration);
    if (!registration || !release) {
        const version = registration?.version ?? "";
        const label = /^[0-9.]{1,30}$/.test(version) ? version : "";
        throw rejectedBuild(
            label,
            platformText("registration", { version: label || platformText("unknownVersion") }),
        );
    }
    const { appDir, dataDir, alias } = registration;
    const { packageName, fingerprints } = release;
    const files = fingerprints.map(([name]) => win32.join(appDir, name));
    const build = verify(files, () => {
        for (const [name, digest] of fingerprints) {
            if (sha256File(win32.join(appDir, name)) !== digest)
                throw launcherFault("package", platformText("fingerprint", { name }));
        }
        return registration.name;
    });
    return {
        packageName,
        appDir,
        binary: win32.join(appDir, "app", "ChatGPT.exe"),
        build,
        dataDir,
        alias,
    };
}
