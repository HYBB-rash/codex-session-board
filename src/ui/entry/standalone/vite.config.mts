import { readFileSync } from "node:fs";
import vueJsx from "@vitejs/plugin-vue-jsx";
import { build } from "esbuild";
import { defineConfig, type Plugin, build as viteBuild } from "vite";
import { operationMetadata } from "../../../compat/operation-registry.js";
import "../../../i18n/command/initialize.js";
import { distributionIssue } from "../../../i18n/command/distribution.js";
import { manifestLabels } from "../../../i18n/standalone.js";
import { boardVue } from "../vue.mjs";

const packageInfo = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const version = JSON.stringify(packageInfo.version);
function standaloneAssets(): Plugin {
    return {
        name: "session-board-assets",
        async generateBundle() {
            const app = await viteBuild({
                ...settings("mcp", "mcp.ts", false),
                configFile: false,
            });
            const outputs = Array.isArray(app) ? app : [app];
            const code = outputs
                .flatMap((item) => ("output" in item ? item.output : []))
                .find((entry) => entry.type === "chunk")?.code;
            if (!code) throw distributionIssue("mcpOutput");
            const script = code.replace(/<\/script/gi, "<\\/script");
            const html = readFileSync("src/ui/entry/standalone/index.html", "utf8");
            this.emitFile({ type: "asset", fileName: "index.html", source: html });
            this.emitFile({
                type: "asset",
                fileName: "version.txt",
                source: `${packageInfo.version}\n`,
            });
            this.emitFile({
                type: "asset",
                fileName: "mcp.html",
                source: `<!doctype html><html lang="en-US"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Codex Enhancer</title></head><body><script>${script}</script></body></html>`,
            });
            this.emitFile({
                type: "asset",
                fileName: "board.svg",
                source: readFileSync("src/ui/assets/board.svg"),
            });
            const base = JSON.parse(readFileSync("src/ui/assets/manifest.webmanifest", "utf8"));
            this.emitFile({
                type: "asset",
                fileName: "manifest.webmanifest",
                source: JSON.stringify({ ...base, ...manifestLabels("en-US") }),
            });
            this.emitFile({
                type: "asset",
                fileName: "board-operations.json",
                source: `${JSON.stringify(operationMetadata, null, 4)}\n`,
            });
            const offline = await build({
                entryPoints: ["src/ui/entry/standalone/offline.ts"],
                bundle: true,
                write: false,
                minify: true,
                target: "es2022",
            });
            const page = offline.outputFiles[0]?.text;
            if (!page) throw distributionIssue("offlineOutput");
            const worker = await build({
                define: { __OFFLINE__: JSON.stringify(page.replace(/<\/script/gi, "<\\/script")) },
                entryPoints: ["src/ui/entry/standalone/sw.ts"],
                bundle: true,
                write: false,
                minify: true,
                target: "es2022",
            });
            const sw = worker.outputFiles[0];
            if (!sw) throw distributionIssue("workerOutput");
            this.emitFile({ type: "asset", fileName: "sw.js", source: sw.contents });
        },
    };
}

function settings(name: string, entry: string, write: boolean) {
    return defineConfig({
        publicDir: false,
        logLevel: "error",
        define: {
            __VERSION__: version,
            __BOARD_OPERATIONS__: JSON.stringify(operationMetadata),
            __VUE_OPTIONS_API__: false,
            "process.env.NODE_ENV": JSON.stringify("production"),
        },
        plugins: [boardVue(), vueJsx(), ...(write ? [standaloneAssets()] : [])],
        build: {
            write,
            target: "es2022",
            outDir: "dist/board-assets",
            emptyOutDir: true,
            lib: {
                name: "SessionBoard",
                entry: `src/ui/entry/standalone/${entry}`,
                formats: ["iife"],
                fileName: () => `${name}.js`,
            },
        },
    });
}

export default settings("board", "web.ts", true);
