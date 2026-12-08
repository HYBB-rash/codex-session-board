import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { capabilityBoundary } from "./check-composer-boundary.mjs";

const exampleDirectory = "src/navigation/examples/";

export function navigationBoundary(path, source) {
    const example = path.startsWith(exampleDirectory);
    return capabilityBoundary(path, source, {
        capability: "Navigation / Layout",
        imports: new Set(
            example ? ["../contract.js"] : ["../../navigation/contract.js", "../../ui/session.js"],
        ),
        typeImports: new Set(example ? [] : ["../../ui/controller.js"]),
        privateMarker:
            /(?:__reactFiber|__webpack_|__rspack_|data-app-shell-|data-app-action-sidebar-|data-codex-enhancer-(?:workspace|conversation)|^(?:historyAction|pathname|submittedThreadId|pendingChatStart|boardRoute)$)/,
    });
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
    const examples = readdirSync(exampleDirectory).filter((name) => name.endsWith(".ts"));
    for (const path of [
        "src/runtime/board/navigation.ts",
        ...examples.map((name) => `${exampleDirectory}${name}`),
    ]) {
        for (const error of navigationBoundary(path, readFileSync(path, "utf8"))) {
            console.error(error);
            process.exitCode = 1;
        }
    }
}
