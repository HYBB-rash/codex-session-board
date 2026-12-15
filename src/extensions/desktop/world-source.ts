import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CloudCommand } from "./cloud.js";
import type { DesktopCommand } from "./world.js";

let bundle: string | undefined;

function browserBundle() {
    bundle ??= readFileSync(join(__dirname, "world.browser.js"), "utf8");
    return bundle;
}

export function desktopContextSource(): string {
    return `(()=>{${browserBundle()}\nreturn enhancerDesktopWorld.sampleDesktopContext();})()`;
}

export function desktopWorldSource(command: DesktopCommand | CloudCommand): string {
    return `(()=>{${browserBundle()}\nreturn enhancerDesktopWorld.desktopWorld(${JSON.stringify(command)});})()`;
}
