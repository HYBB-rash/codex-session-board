import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { activePlacement } from "../../extensions/placement.js";
import { cliIssue } from "../../i18n/command/cli.js";
import { sha256 } from "../../installer/file-hash.js";
import { writePrivateFile } from "../../installer/system-files.js";
import { object } from "../operations.js";

export function loadCliConfig(path: string | undefined) {
    if (!path) return {};
    const raw = object<"enhancerStateDir" | "legacy_mode">(JSON.parse(readFileSync(path, "utf8")));
    if (!raw) throw cliIssue("invalidConfig");
    const state = raw.enhancerStateDir;
    if (state !== undefined && (typeof state !== "string" || !state.trim())) {
        throw cliIssue("invalidDirectory");
    }
    return {
        stateDir: typeof state === "string" ? resolve(dirname(path), state) : undefined,
        legacy: raw.legacy_mode === true,
    };
}

export function migrateSections(source: string, output: string) {
    const input = readFileSync(source);
    const config = object<"status_sections" | "native_sections" | "legacy_mode" | "data_dir">(
        JSON.parse(input.toString("utf8")),
    );
    const sectionMap = object(config?.status_sections);
    if (config?.native_sections !== true || config.legacy_mode === true || !sectionMap) {
        throw cliIssue("missingLegacyConfig");
    }
    const removedStates = Object.keys(sectionMap).filter((key) => !activePlacement(key));
    for (const name of removedStates) Reflect.deleteProperty(sectionMap, name);
    for (const name of [
        "taskSidebar",
        "legacyMode",
        "fourColumns",
        "todoSupported",
        "todos",
        "todoHandoffs",
    ])
        Reflect.deleteProperty(config, name);
    const dataDirectory = config.data_dir;
    if (typeof dataDirectory === "string" && dataDirectory.trim()) {
        config.data_dir = resolve(dirname(source), dataDirectory);
    }
    const historical = { ...config, mode: "four", taskState: "migration" };
    writePrivateFile(output, `${JSON.stringify(historical, null, 2)}\n`);
    return {
        source,
        target: output,
        removedStates,
        sourceSha256: sha256(input),
    };
}
