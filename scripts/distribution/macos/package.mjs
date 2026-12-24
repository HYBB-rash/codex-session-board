import { execFileSync } from "node:child_process";
import { chmodSync, closeSync, openSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { sha256File } from "../../../dist/installer/file-hash.js";
import { preparePayload } from "../payload.mjs";

export const macSources = [
    "scripts/build-mac-listener.sh",
    "src/installer/official/mac-listener.c",
    "src/installer/official/mac-listener.test.c",
    "scripts/distribution/macos/launcher.c",
    "scripts/distribution/macos/language.sh",
    "scripts/distribution/macos/build.sh",
];
const options = [
    "-T",
    "-oBatchMode=yes",
    "-oForwardAgent=no",
    "-oForwardX11=no",
    "-oClearAllForwardings=yes",
    "-oStrictHostKeyChecking=yes",
    "-oConnectTimeout=10",
    "-oServerAliveInterval=10",
    "-oServerAliveCountMax=3",
];

export function requireBuilder(host) {
    if (!host || !/^[a-z0-9][\w.-]{0,127}$/i.test(host))
        throw new Error("Set CODEX_ENHANCER_MAC_BUILDER to a trusted Apple Silicon SSH alias");
    return host;
}

function ssh(host, script, input, output) {
    const read = input ? openSync(input, "r") : undefined;
    const write = output ? openSync(output, "wx") : undefined;
    try {
        return execFileSync("ssh", [...options, requireBuilder(host), script], {
            encoding: "utf8",
            timeout: 240_000,
            stdio: [read ?? "ignore", write ?? "pipe", "inherit"],
        })?.trim();
    } finally {
        if (read !== undefined) closeSync(read);
        if (write !== undefined) closeSync(write);
    }
}

function remoteWorkspace(host) {
    const path = ssh(
        host,
        "set -eu; umask 077; test \"$(uname -sm)\" = 'Darwin arm64'; /usr/bin/mktemp -d /private/tmp/codex-enhancer.XXXXXXXXXX",
    );
    if (!/^\/private\/tmp\/codex-enhancer\.[a-zA-Z0-9]{10}$/.test(path))
        throw new Error("Unexpected Mac workspace path");
    const run = (script, input, output) =>
        ssh(host, `set -eu; umask 077; cd ${path}; ${script}`, input, output);
    function upload(archive, directory, files) {
        for (const file of files) {
            const source = resolve(directory, file);
            if (source !== realpathSync.native(source)) throw new Error("Refusing linked input");
        }
        execFileSync("tar", ["-czf", archive, "-C", directory, ...files]);
        run("/usr/bin/tar -xzf -", archive);
    }
    return {
        run,
        upload,
        close: () => ssh(host, `/bin/rm -rf ${path}`),
    };
}

async function remotePackage(work, version, output, alias) {
    const remote = remoteWorkspace(alias);
    try {
        remote.upload(join(work, "tools.tgz"), ".", macSources);
        const helper = join(work, "mac-listener-arm64");
        remote.run(
            "/bin/sh scripts/build-mac-listener.sh bin >&2; /bin/cat bin/mac-listener-arm64",
            undefined,
            helper,
        );
        chmodSync(helper, 0o755);
        const manifest = await preparePayload(join(work, "payload"), "macos-arm64", helper);
        remote.upload(join(work, "payload.tgz"), work, ["payload"]);
        const digest = remote.run(
            `/bin/sh scripts/distribution/macos/build.sh "$PWD/payload" ${version} "$PWD/output.pkg" >&2; /usr/bin/shasum -a 256 output.pkg`,
        );
        remote.run("/bin/cat output.pkg", undefined, output);
        if (digest !== `${sha256File(output)}  output.pkg`)
            throw new Error("Mac transfer failed verification");
        return manifest;
    } finally {
        remote.close();
    }
}

export async function macPackage(work, version, output, alias) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Invalid macOS package version");
    if (alias) return remotePackage(work, version, output, requireBuilder(alias));
    const payload = join(work, "payload");
    execFileSync("/bin/sh", [macSources[0], work], { stdio: "inherit" });
    const manifest = await preparePayload(payload, "macos-arm64", join(work, "mac-listener-arm64"));
    execFileSync("/bin/sh", [macSources.at(-1), payload, version, output], { stdio: "inherit" });
    return manifest;
}
