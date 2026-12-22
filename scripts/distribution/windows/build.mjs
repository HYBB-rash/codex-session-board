import { execFileSync } from "node:child_process";
import { closeSync, openSync, readSync } from "node:fs";
import { join } from "node:path";

import { fedoraTool } from "../fedora/tools.mjs";

function checkSetup(file) {
    const descriptor = openSync(file, "r");
    try {
        const bytes = Buffer.alloc(4096);
        const size = readSync(descriptor, bytes);
        const pe = bytes.readUInt32LE(0x3c);
        if (
            bytes.readUInt16LE(0) !== 0x5a4d ||
            pe + 6 > size ||
            bytes.readUInt32LE(pe) !== 0x4550 ||
            bytes.readUInt16LE(pe + 4) !== 0x8664
        )
            throw new Error("NSIS did not generate an x64 installer");
    } finally {
        closeSync(descriptor);
    }
}

export function windowsPackage(payload, version, output, work) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Invalid Windows package version");
    const flag = process.platform === "win32" ? "/" : "-";
    const args = [
        "WX",
        "V2",
        `DVERSION=${version}`,
        `DPAYLOAD=${payload}`,
        `DOUTPUT=${output}`,
    ].map((arg) => flag + arg);
    const { program, nsis } = process.env.MAKENSIS
        ? { program: process.env.MAKENSIS }
        : fedoraTool("makensis", work);
    execFileSync(program, [`${flag}NOCONFIG`, ...args, join(import.meta.dirname, "setup.nsi")], {
        env: nsis ? { ...process.env, NSISDIR: nsis } : process.env,
        stdio: "inherit",
    });
    checkSetup(output);
}
