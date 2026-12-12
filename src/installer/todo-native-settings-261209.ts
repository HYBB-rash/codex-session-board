import { patchAnchors } from "./todo-native-renderer.js";

const bridge = "globalThis.__codexEnhancerTodoNative";

function match(source: string, pattern: RegExp) {
    const [first, duplicate] = source.matchAll(pattern);
    if (!first || duplicate) throw new Error(`TODO native setting changed: ${pattern.source}`);
    return first;
}

export function patchModel261209(source: string) {
    const [setter, options, persist] = match(
        source,
        /async function\(e,t,(\w+)\)\{let\{serviceTier:\w+,threadSettings:\w+,daybreak:\w+,persistAsDefault:(\w+)\}=\1\?\?\{\};/g,
    );
    const [guard, draft, flag] = match(source, /\}let \w+=(\w+)&&!1===(\w+),\w+=\w+\|\|\w+\(/g);
    if (persist !== flag || source.indexOf(guard) < source.indexOf(setter))
        throw new Error("TODO draft model persistence changed");
    const prefix = `async function(e,t,${options}){`;
    return patchAnchors(source, [
        setter,
        prefix +
            `const todoOptions=${bridge}?.model(${draft},${options});if(todoOptions===null)return!1;` +
            `${options}=todoOptions??${options};` +
            setter.slice(prefix.length),
    ]);
}

export function patchMode261209(source: string) {
    const [module] = match(
        source,
        /\bV7vi\(e,t,\w+\)\{.*?getModeForSelection:[\w$]+,setSelectedMode:[\w$]+,isLoading:/gs,
    );
    const [entry, loader] = match(module, /^V7vi\(e,t,(\w+)\)\{/g);
    const [, thread] = match(module, /,(\w+)=void 0===e\?null:e,/g);
    const [saved, mode, read] = match(module, /,(\w+)=(\(0,\w+\.L7\)\(\(0,\w+\.yv\)\(\w+\._\)\))/g);
    const setter = `async e=>{if(${thread}){try{await `;
    const updated = patchAnchors(
        module,
        [entry, `${entry}const todoModeReact=${loader}("AApV");`],
        [
            saved,
            `,todoSavedMode=${read},${mode}=todoModeReact.useSyncExternalStore(` +
                `${bridge}?.subscribePermission??(()=>()=>{}),()=>${bridge}?.mode(${thread}))??todoSavedMode`,
        ],
        [setter, setter.replace("{if", `{if(${bridge}?.setMode(${thread},e))return;if`)],
    );
    return patchAnchors(source, [module, updated]);
}

export function patchEnvironment261209(source: string) {
    const entry = 'nn0H:(function(e,t,n){var r=n("niyd")';
    const selection = "_=I(p,u),v=(0,a.No)((0,i.yv)(null==_?void 0:y))??{},";
    const update = "G=e=>{null!=_&&m.set(y,t=>({...t,[_]:e}))}";
    const reset = "s=()=>{if(null==_)return;let e=`${u}:`;m.set(y";
    return patchAnchors(
        source,
        [entry, entry.replace("var r=", 'const todoEnvironmentReact=n("AApV");var r=')],
        [
            selection,
            selection.replace(",v=", ",todoSaved=") +
                `todoEnvironment=todoEnvironmentReact.useSyncExternalStore(${bridge}?.subscribePermission??(()=>()=>{}),()=>${bridge}?.environment(u,p)),` +
                "v=todoEnvironment===void 0?todoSaved:{...todoSaved,[_]:todoEnvironment},",
        ],
        [update, update.replace("{null", `{if(${bridge}?.setEnvironment(u,p,e))return;null`)],
        [reset, reset.replace("{if", `{if(${bridge}?.setEnvironment(u,p,null))return;if`)],
    );
}
