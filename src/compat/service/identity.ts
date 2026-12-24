import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { compatIssue } from "../../i18n/wire/compat.js";
import { isSha256, sha256 } from "../../installer/file-hash.js";
import {
    bundledDesktop,
    inPlaceReleaseStore,
    inPlaceUserDirectory,
} from "../../installer/paths.js";
import { verifyDesktopFiles } from "../../installer/release/desktop.js";
import {
    releaseFiles,
    releaseManifestName,
    verifyRelease,
} from "../../installer/release/manifest.js";
import { activeRelease } from "../../installer/release/store.js";
import { allowErrno } from "../../installer/system-files.js";
import { assetsDirectory, object } from "../operations.js";

const defaultPort = 18767;
const inPlacePort = 18768;
const output = dirname(assetsDirectory);

export interface ServiceIdentity {
    readonly directory: string;
    readonly build: string;
    readonly config: string;
    readonly port: number;
}

function orderedObject(_key: string, value: unknown): unknown {
    const record = object(value);
    return record
        ? Object.fromEntries(
              Object.keys(record)
                  .sort()
                  .map((key) => [key, record[key]]),
          )
        : value;
}

function readBoardConfig(directory: string) {
    const result = allowErrno(() => {
        const value: unknown = JSON.parse(readFileSync(join(directory, "config.json"), "utf8"));
        const config = object<"port">(value);
        if (!config) throw new Error(compatIssue.object);
        return config;
    }, "ENOENT");
    return result?.value ?? {};
}

export function serviceConfiguration(directory: string): { port: number; digest: string } {
    const config = readBoardConfig(directory);
    const fallback =
        directory === join(inPlaceUserDirectory(), "session-board") ? inPlacePort : defaultPort;
    const port = config.port === undefined ? fallback : config.port;
    if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(compatIssue.invalidPort);
    }
    return {
        port,
        digest: sha256(JSON.stringify({ ...config, port }, orderedObject)),
    };
}

export function serviceBuild(): string {
    const packageRoot = dirname(output);
    if (bundledDesktop) return sha256(JSON.stringify(verifyDesktopFiles(packageRoot)));
    const build = existsSync(join(packageRoot, releaseManifestName))
        ? verifyRelease(packageRoot)
        : releaseFiles(output);
    return sha256(JSON.stringify(build));
}

export function expectedServiceBuild(stateRoot: string): string {
    const store =
        stateRoot === inPlaceUserDirectory() ? inPlaceReleaseStore() : join(stateRoot, "releases");
    const active = activeRelease(store);
    return active ? sha256(JSON.stringify(active)) : serviceBuild();
}

export function readServiceIdentity(value: unknown): ServiceIdentity | null {
    const identity = object<"directory" | "build" | "config" | "port">(value);
    if (
        typeof identity?.directory !== "string" ||
        !isAbsolute(identity.directory) ||
        !isSha256(identity.build) ||
        !isSha256(identity.config) ||
        typeof identity.port !== "number" ||
        !Number.isInteger(identity.port) ||
        identity.port < 0 ||
        identity.port > 65535
    ) {
        return null;
    }
    const { directory, build, config, port } = identity;
    return { directory, build, config, port };
}

export function sameServiceIdentity(expected: ServiceIdentity, actual: ServiceIdentity): boolean {
    return (
        expected.directory === actual.directory &&
        expected.build === actual.build &&
        expected.config === actual.config &&
        expected.port === actual.port
    );
}
