import { composerBinding, patchComposerFilePicker } from "./todo-native-composer.js";
import { patchAnchors } from "./todo-native-renderer.js";

const bridge = "globalThis.__codexEnhancerTodoNative";
const variants = {
    21633: {
        state: "lM",
        store: "ov",
        target: "fo",
        fallbackHost: "lE",
        projectFallback: "l_?.id??lk",
        draft: "oP",
        model: "o_",
        plan: "cm",
        branch: "uk",
        setMode: "oN",
        setWorkspace: "s6",
        permissions: { mode: "sP", profile: "sF", override: "sO", selection: "sK" },
        submit: "fU",
        prewarm: "hasFollowUp:null!=a9||lu,hasImageAttachment:",
        editorReady: "let vY=(0,o.jsx)(cq.P,{ref:ur,active:",
        picker: "vm",
        addFiles: "b",
    },
    32027: {
        state: "lk",
        store: "ow",
        target: "fa",
        fallbackHost: "l_",
        projectFallback: "lL?.id??lj",
        draft: "oR",
        model: "oL",
        plan: "cp",
        branch: "uS",
        setMode: "oU",
        setWorkspace: "s8",
        permissions: { mode: "sR", profile: "sO", override: "sN", selection: "sG" },
        submit: "fB",
        prewarm: "hasFollowUp:null!=le||lm,hasImageAttachment:",
        editorReady: "let vJ=(0,o.jsx)(cK.P,{ref:ul,active:",
        picker: "vp",
        addFiles: "w",
    },
} as const;

export function patchComposer261209(build: keyof typeof variants) {
    const spec = variants[build];
    const { state, store, target, submit, prewarm, editorReady, picker, addFiles, fallbackHost } =
        spec;
    const binding = composerBinding({
        ...spec,
        auth: "T",
        editor: "rI",
        intl: "rK",
        attachments: "e1",
        draftKey: `e7.RH,(0,eK.SN)(${store}.value)`,
        permissions: { ...spec.permissions, approval: "sD", thread: "ld", context: "sq" },
    });
    const route = `{state:${state}}=lA,`;
    const primary = `${submit}=(0,tN.K)((e,t)=>{let n=e;if(null!=t&&"local"===${target}.type)`;
    const automatic = "let W=(0,tN.K)(async(t={})=>{let o={stack:[],error:void 0,hasError:!1}";
    const annotation = 'k=(0,tN.K)(async t=>{let o="artifact-annotation-direct-submit"';
    const eligible = "z=!r.disabled&&!r.submitDisabled&&!r.workHomePolicyBlocking";
    return (source: string) => {
        const patched = patchAnchors(
            source,
            [
                route,
                `${route}todoRoute=typeof ${state}?.codexEnhancerTodoId==="string"?${state}.codexEnhancerTodoId:null,`,
            ],
            [prewarm, prewarm.replace(":null", ":!!todoRoute||null")],
            [
                primary,
                primary.replace(
                    "{let n=e;",
                    `{if(todoRoute){if(e?.followUpGesture!=="primary")return;` +
                        `if(${bridge})return ${bridge}.save(todoRoute,rI.view.dom);` +
                        `return ${store}.get(ec.Id).danger("无法保存 TODO，输入已保留")}let n=e;`,
                ),
            ],
            [automatic, automatic.replace("{let o=", "{if(todoRoute)return;let o=")],
            [annotation, annotation.replace("{let o=", "{if(todoRoute)return;let o=")],
            [eligible, eligible.replace("z=", "z=!todoRoute&&")],
            [editorReady, binding + editorReady],
        );
        return patchComposerFilePicker(patched, {
            picker: `${picker}=function(e){let t,n,l,r,i,s,d,c=(0,a.c)(53),`,
            menuHost: "m",
            menu: `let p={addPickedFiles:${addFiles},appshot:t,executionTargetHostId:m,`,
            props: `}({executionTargetCwd:${fallbackHost}.cwd,executionTargetHostId:se,getAppshot`,
        });
    };
}
