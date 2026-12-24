import { homedir } from "node:os";
import * as path from "node:path";
import { controlIssue } from "../i18n/command/control.js";

export function packagedNode(root: string, platform = process.platform) {
    if (platform === "darwin") return path.resolve(root, "../../MacOS/node");
    return path.join(root, "runtime", platform === "win32" ? "node.exe" : "node");
}

export function linuxUserRoot(home = homedir(), env: NodeJS.ProcessEnv = process.env) {
    const { XDG_DATA_HOME: data } = env;
    const base = data && path.isAbsolute(data) ? data : path.join(home, ".local/share");
    return path.join(base, "codex-enhancer", "official");
}

export function desktopStateRoot(
    platform = process.platform,
    home = homedir(),
    env: NodeJS.ProcessEnv = process.env,
) {
    if (platform === "linux") return linuxUserRoot(home, env);
    if (platform === "darwin") return path.join(home, "Library/Application Support/Codex Enhancer");
    const { LOCALAPPDATA: data } = env;
    if (platform === "win32" && data && /^[a-z]:\\/i.test(data))
        return path.win32.join(data, "CodexEnhancer");
    throw controlIssue("privateData");
}
