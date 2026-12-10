import { execFileSync } from "node:child_process";

export function runBoardStorageWrite<Result>(
    worker: string[],
    input: unknown,
    write: () => Result,
): Result {
    if (process.getBuiltinModule("node:sqlite")) return write();
    return JSON.parse(
        execFileSync(process.execPath, ["--experimental-sqlite", ...worker], {
            input: JSON.stringify(input),
            encoding: "utf8",
            maxBuffer: Infinity,
            windowsHide: true,
            env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        }),
    ) as Result;
}
