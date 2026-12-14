import { win32 } from "node:path";
import { sha256File } from "../file-hash.js";
import { buildVerifier } from "./host-integrity.js";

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
const version = "26.1120.6357.0";
export const windowsProfile = String.raw`Codex\web\Codex`;
export const windowsFamily = "OpenAI.Codex_2p2nqsd0c76g0";
export const windowsPackage = `OpenAI.Codex_${version}_x64__2p2nqsd0c76g0`;
const fingerprints = [
    ["AppxManifest.xml", "bed3e533fb17f93b2116edb5953aeedf6bb36d649092df75b3d4b50a416b0887"],
    ["AppxSignature.p7x", "51918b592c7184412c008b9cc792caa31254cabf51c73d82cd5130f501d14f87"],
    ["app/ChatGPT.exe", "3faf2e19ac473cffee6b2b27199bd922b5aedeb3c9f5b7c73f2f488f3824bbb3"],
    ["app/resources/app.asar", "c524092e7df40f372081771fe2afe1b2fdf4920c6df014c5432b4517a5330ba0"],
    ["app/resources/codex.exe", "2a1ec3f1dd463fd30224be4c0c67d3fe83d3d863a3d7539ccad366952436d2aa"],
] as const;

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

export function supportedWindowsPackage(registration: WindowsRegistration) {
    const pkg = registration;
    return (
        pkg.name === windowsPackage &&
        pkg.family === windowsFamily &&
        pkg.publisher === "CN=50BDFD77-8903-4850-9FFE-6E8522F64D5B" &&
        pkg.signature === "Store" &&
        pkg.status === "Ok" &&
        pkg.development === false &&
        pkg.architecture.toLowerCase() === "x64" &&
        pkg.version === version &&
        /^[a-z]:\\(?:Program Files\\)?WindowsApps$/i.test(win32.dirname(pkg.appDir)) &&
        win32.normalize(pkg.appDir) === pkg.appDir &&
        win32.basename(pkg.appDir) === windowsPackage &&
        win32.normalize(pkg.dataDir) === pkg.dataDir &&
        pkg.dataDir.endsWith(`\\${windowsProfile}`)
    );
}

export function windowsBuild(registration: WindowsRegistration | null) {
    if (!registration || !supportedWindowsPackage(registration))
        throw new Error("Windows 官方 Codex 注册、签名或版本不匹配，请从官方图标启动。");
    const { appDir, dataDir, alias } = registration;
    const files = fingerprints.map(([name]) => win32.join(appDir, name));
    const build = verify(files, () => {
        for (const [name, digest] of fingerprints) {
            if (sha256File(win32.join(appDir, name)) !== digest)
                throw new Error(`Windows 官方文件指纹不匹配：${name}`);
        }
        return registration.name;
    });
    return { appDir, binary: win32.join(appDir, "app", "ChatGPT.exe"), build, dataDir, alias };
}
