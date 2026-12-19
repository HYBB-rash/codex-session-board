export interface FedoraProfile {
    readonly version: string;
    readonly headerSha256: string;
    readonly payloadSha256: string;
    readonly binarySha256: string;
    readonly launcherSha256: string;
    readonly backendSha256: string;
    readonly archiveSha256: string;
    readonly rendererSha256: string;
    readonly renderer: `/assets/${string}.js`;
}

export const fedoraProfiles: readonly FedoraProfile[] = [
    {
        version: "26.1212.42035",
        headerSha256: "76010148e0521a4e8941683ef3f0990538090b0776267f6f22d993e7652741cb",
        payloadSha256: "9a647726c4f96e3e97328210734770200afb53ed0802f3a3042ae275752c4b2b",
        binarySha256: "f9506fa1e0617425a229db2f5cf550400dad5d43af53d4bdb40705a0c5ae8b19",
        launcherSha256: "8f983245c6c07070e2cdc480be50ec239e0f18ee36069126649d0692595c86ad",
        backendSha256: "1b3cd8e23f19a678b9c8b42b8e78fd9b81c723f9774d4f5f4979e26aaae15854",
        archiveSha256: "3c732c6c3c06a99f621e86d8700c2c44062ab2cfb47a8d1f33bd16941cbdfe05",
        rendererSha256: "aaab86d3a0a19bd242dab60e2f7bb8ad132eeb3d2a9063550b96e084171747b1",
        renderer: "/assets/348410.7f40cae9d5.js",
    },
];
