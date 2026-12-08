import {
    annotationSubmission,
    composerBinding,
    composerSubmission,
    patchComposerFilePicker,
} from "./todo-native-composer.js";
import { patchAnchors } from "./todo-native-renderer.js";

export const composerAsset101703 = "852088.50ab00f41d.js";

const composer = {
    store: "lN",
    target: "gE",
    fallbackHost: "rP",
    projectFallback: "rS??i4?.id??r_",
    draftKey: "tE.RH,(0,ej.SN)(lN.value)",
    editor: "sy",
    intl: "sJ",
    draft: "aP",
    model: "sa",
    plan: "mw",
    attachments: "oc",
    branch: "f0",
    setMode: "aW",
    setWorkspace: "cc",
    permissions: { state: "mX.permissions", mode: "dG", profile: "dX", approval: "dQ" },
};
const bindComposer = composerBinding(composer);

export function patchComposer101703(source: string): string {
    const editor = 'w_=sI.ui?.active===!0&&"synthetic"===sI.ui.activation;';
    const bound = patchAnchors(
        source,
        [
            "let mX=tb,ph=",
            'const todoRoute=typeof rC?.codexEnhancerTodoId==="string"?rC.codexEnhancerTodoId:null;let mX=tb,ph=',
        ],
        ["let gl=function(e){", "let gl=function(e,todoDraft){"],
        ["Z}(n_);aw[308]", "Z}(n_,todoRoute);aw[308]"],
        ["let Y=(0,nx.K)(l);g[36]", "let Y=(0,nx.K)(()=>{if(!todoDraft)l()});g[36]"],
        ["let Z=(0,nx.K)(r);return g[42]", "let Z=(0,nx.K)(()=>{if(!todoDraft)r()});return g[42]"],
        ...annotationSubmission("m[31]!==L?(l=async e=>{"),
        ...composerSubmission(composer, {
            register: "let vd=(0,nx.K)",
            submit: "n3",
            autoSubmit: "let H=(0,nx.K)(async(a={})=>{let l=",
            targetAnchors: ["},submitTarget:gE}),vl=vt,vr=vn,vs="],
        }),
        [
            "let{agentMode:dG,isAgentModeLoading:dV,",
            "let{setAgentMode:todoSetPermissionMode,setPermissionProfileId:todoSetPermissionProfile,agentMode:dG,isAgentModeLoading:dV,",
        ],
        [editor, editor + bindComposer],
    );
    return patchComposerFilePicker(bound, {
        picker: "vY=function(e){let t,n,l,r,s,d,c,u=(0,a.c)(52),",
        menuHost: "f",
        props: "}({executionTargetCwd:rP.cwd,executionTargetHostId:di,getAppshot",
    });
}
