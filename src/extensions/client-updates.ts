export const clientUpdateChannel = "codex-enhancer:official-update-ready";

type UpdateModule = { id: "Dlyg"; emitter: null | "IqdP" } | { id: "Jax8"; emitter: "cS6K" };

export const fedoraUpdateModules: ReadonlyMap<string, UpdateModule> = new Map([
    ["26.1212.42035", { id: "Dlyg", emitter: null }],
    ["26.1215.41732", { id: "Dlyg", emitter: "IqdP" }],
    ["26.1218.51550", { id: "Jax8", emitter: "cS6K" }],
]);
