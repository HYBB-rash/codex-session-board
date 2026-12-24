import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { distributionIssue } from "../../../dist/i18n/command/distribution.js";
import { sha256 } from "../../../dist/installer/file-hash.js";

const packages = {
    rpmsign: {
        "rpm-sign-6.1.0-1.fc45.x86_64.rpm":
            "72c6bc55b8e4263a0e7069414d10b6032dbb53c5b30f3f563c4953d14f0aea6f",
    },
    makensis: {
        "mingw-nsis-base-3.12-2.fc45.x86_64.rpm":
            "2af944c51fc4adefcaef6207eebcdb9ea8fa7d40cbe17d01d465797af63b1cf5",
        "mingw32-nsis-3.12-2.fc45.noarch.rpm":
            "bbde8c68b71ebc63fcc491bc84c9943d141c85c974acac272af777157531440c",
        "mingw64-nsis-3.12-2.fc45.noarch.rpm":
            "bb11a8aec287d0d3f1cf3fad6621c9dbea9fff9a851cec006373765f079c7fd0",
    },
};

export function fedoraTool(name, work) {
    if (process.platform !== "linux") return { program: name };
    const cache = resolve("state/installer-cache");
    const rpms = Object.entries(packages[name]);
    if (!rpms.some(([file]) => existsSync(join(cache, file)))) return { program: name };
    const root = join(work, name);
    mkdirSync(root);
    for (const [file, digest] of rpms) {
        const input = readFileSync(join(cache, file));
        if (sha256(input) !== digest) throw distributionIssue("buildDependency", { file });
        execFileSync("/usr/bin/rpmkeys", ["--checksig", "-"], { input });
        execFileSync("/usr/bin/bsdtar", ["-xf", "-", "-C", root], { input });
    }
    return { program: join(root, "usr/bin", name), nsis: join(root, "usr/share/nsis") };
}
