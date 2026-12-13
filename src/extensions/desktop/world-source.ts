import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CloudCommand } from "./cloud.js";
import type { DesktopCommand } from "./world.js";

let bundle: string | undefined;

export function desktopWorldSource(command: DesktopCommand | CloudCommand): string {
    bundle ??= readFileSync(join(__dirname, "world.browser.js"), "utf8");
    return `(()=>{${bundle}\nreturn enhancerDesktopWorld.desktopWorld(${JSON.stringify(command)});})()`;
}
