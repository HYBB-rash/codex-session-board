import { execFileSync } from "node:child_process";

export function extractPlist(file: string, key: string, format: "raw" | "json" = "raw"): string {
    return execFileSync("/usr/bin/plutil", ["-extract", key, format, "-o", "-", file], {
        encoding: "utf8",
    });
}
