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
    {
        version: "26.1215.41732",
        headerSha256: "e70ae84e74b4fe14717d26e6801566cd4d775cedc8b647a2edf5191f9ba2f383",
        payloadSha256: "2103a553098831510775a5ae32a6e2e18b0f1462b68d405c2060255782b4cf8e",
        binarySha256: "0ad5250cb32d013ed4f1d02151c3966060e478abdd24014eee416faa254a68dd",
        launcherSha256: "8f983245c6c07070e2cdc480be50ec239e0f18ee36069126649d0692595c86ad",
        backendSha256: "a0cf6db450c63382a7b403e7a099c0e1e039d5c920462a670bd8bdcb5b0c1ea4",
        archiveSha256: "af95efd6dc50abdb2cf284793127733388e6ebc701081539f0faeb5505b0d533",
        rendererSha256: "02cf699dd39059a61d8abeee1baefc7dfd691222edd4ecc83ebcb33189404679",
        renderer: "/assets/348410.eb8ef245d5.js",
    },
    {
        version: "26.1218.51550",
        headerSha256: "227019ef4ec7b705a062f7f36458247a88d4e45d363be517768741191838ec23",
        payloadSha256: "5639d9eef28653524c587707ebdbc0c4efa2901f7cb210d3605d4b7ba6ef4452",
        binarySha256: "899d6d4dcb46ba114b2f11c0ad6706ed1ea5104c9ce7e238f0e99c14df69a9a4",
        launcherSha256: "8f983245c6c07070e2cdc480be50ec239e0f18ee36069126649d0692595c86ad",
        backendSha256: "80b151d2cfd5870be61ffc168c2b001fa34cd10ed6421e3416f9bb70e82e2ceb",
        archiveSha256: "c3c45795ca81e4f0716f2f540254f1186ced5fda593da3835fad64beaf3a6e4e",
        rendererSha256: "ed844192887e11d0a4aace7161bd5658c4302033df0fd8bfa419fc5743c2c6f3",
        renderer: "/assets/348410.31468bbfc6.js",
    },
];
