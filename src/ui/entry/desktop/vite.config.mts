import vueJsx from "@vitejs/plugin-vue-jsx";
import { defineConfig } from "vite";
import { boardVue } from "../vue.mjs";

export default defineConfig({
    plugins: [boardVue(), vueJsx()],
    build: {
        target: "es2022",
        outDir: "dist/runtime",
        emptyOutDir: false,
        lib: {
            entry: "src/ui/entry/desktop/preload.ts",
            formats: ["cjs"],
            fileName: () => "preload.js",
        },
        rolldownOptions: { external: ["electron"] },
    },
});
