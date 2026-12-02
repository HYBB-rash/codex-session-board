import { execFileSync } from "node:child_process";
import { join } from "node:path";

export const bundlePlistPath = join("Contents", "Info.plist");

export function bundlePlist(bundle: string): string {
    return join(bundle, bundlePlistPath);
}

export function extractPlist(file: string, key: string, format: "raw" | "json" = "raw"): string {
    return execFileSync("/usr/bin/plutil", ["-extract", key, format, "-o", "-", file], {
        encoding: "utf8",
    });
}

export function replacePlistString(file: string, key: string, value: string): void {
    execFileSync("/usr/bin/plutil", ["-replace", key, "-string", value, file]);
}
