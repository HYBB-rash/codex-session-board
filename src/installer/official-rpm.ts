export const officialApp = "/usr/lib/chatgpt";
export const officialLauncher = `${officialApp}/codex-launcher`;
export const officialBinary = `${officialApp}/ChatGPT`;

export function officialPackage(version: string) {
    return `chatgpt-${version}-1.x86_64`;
}

export function isOfficialRpm(name: string, signature: string): boolean {
    return (
        /^chatgpt-\d+\.\d+\.\d+-\d+\.x86_64$/.test(name) && /\b4a3b4a566c4660e4$/i.test(signature)
    );
}

const builds = [
    {
        version: "26.1209.21633",
        archiveSha256: "2f513b0d51c3e036e17a65f789f0fa2e684846bace0ffe52943f76e3af618fb3",
        backendSha256: "9c63c07ba91a93d5b428fde9bdc50eba7afcef8b8aab0b2e563e83937a75d292",
        rendererSha256: "5bd861060bc9b6e195b392b5d400358c588e16884948af171eb443cbd5b9f323",
    },
    {
        version: "26.1209.22210",
        archiveSha256: "dd00c70ed5810c5db4baa465878e5198cf13e6ec705e24cb5340ebb01e36b3e2",
        backendSha256: "601d7a778446c76f8d1df3521d5a72b4a302fd758785f07d533e6ae185230b40",
        rendererSha256: "1ef627ecd7080bb367bc83edd5d874430c508c4d20b1983a599d4dff6b7e3723",
    },
    {
        version: "26.1209.32027",
        archiveSha256: "69499c005e77e8efc2ec35df526b9790c0c545407a5aa0ebb895a4ce57bbdd52",
        backendSha256: "09896056e5ecc23fa753f5bc300cdde6bf0226f5d09aa2fe9f3e7271bfc72d5e",
        rendererSha256: "9868f2c193e3b8ee5dbf8361bead004c73f531cce24c3963d19b44f330c36a3e",
    },
] as const;

export function requireCompatibleBuild(version: string) {
    const build = builds.find((candidate) => candidate.version === version);
    if (!build)
        throw new Error(`官方 chatgpt RPM ${version} 尚未通过兼容性验证，请从原版入口打开。`);
    return {
        ...build,
        binarySha256: "2791301b7123bc2a787215938aaedc4155074f452776988813326a2485c4e250",
        launcherSha256: "8f983245c6c07070e2cdc480be50ec239e0f18ee36069126649d0692595c86ad",
    };
}
