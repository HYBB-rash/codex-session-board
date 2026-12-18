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

export const fedoraProfiles: readonly FedoraProfile[] = [];
