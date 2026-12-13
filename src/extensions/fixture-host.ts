import assert from "node:assert/strict";
import type { CardRecord } from "./session-record.js";

export function fixtureHost() {
    const paths = new Map<string, string>();
    function files(method: string, params: object) {
        const { path, command, cwd, dataBase64 } = params as {
            path: string;
            command: string[];
            cwd: string;
            dataBase64: string;
        };
        switch (method) {
            case "fs/watch":
            case "fs/unwatch":
                return {};
            case "fs/readDirectory":
                return {
                    entries: [...paths.keys()]
                        .filter((name) => name.startsWith(`${path}/`))
                        .map((name) => ({ fileName: name.slice(path.length + 1), isFile: true })),
                };
            case "fs/readFile": {
                const value = paths.get(path);
                assert(value, path);
                return { dataBase64: value };
            }
            case "fs/writeFile":
                paths.set(path, dataBase64);
                return {};
            case "fs/remove":
                paths.delete(path);
                return {};
            case "command/exec":
                return publish(command, cwd);
            default:
                return assert.fail(method);
        }
    }
    function publish(command: string[], cwd: string) {
        const owned = command[3] === "enhancer-ledger-publication";
        if (command[0] === "/bin/sh" && !owned) return { exitCode: 0 };
        const from = owned ? `${cwd}/${command[5]}` : command[1];
        const to = owned ? `${cwd}/${command[6]}` : command[2];
        assert(from && to);
        if (
            owned &&
            paths.get(`${cwd}/identity`) !== Buffer.from(command[4] ?? "").toString("base64")
        )
            return { exitCode: 73 };
        const data = paths.get(from);
        assert(data);
        if (paths.has(to)) return { exitCode: 1 };
        paths.set(to, data);
        return { exitCode: 0 };
    }
    function record(id: string) {
        const records = [...paths]
            .filter(
                ([path]) =>
                    path.includes("enhancer-tasks-") &&
                    path.includes(`/${id}.`) &&
                    path.endsWith(".json"),
            )
            .map(([, data]) => {
                const entry = JSON.parse(Buffer.from(data, "base64").toString());
                return (entry.session ?? entry.record) as CardRecord;
            });
        return records.sort((a, b) => b.version - a.version)[0];
    }
    return { files, record };
}
