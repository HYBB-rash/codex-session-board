import { existsSync, readFileSync } from "node:fs";
import vue from "@vitejs/plugin-vue";

export function boardVue() {
    return vue({
        features: { customElement: /\/(?:BoardPage|ColumnSort)\.vue$/ },
        script: {
            fs: {
                fileExists: existsSync,
                readFile: (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined),
            },
        },
    });
}
