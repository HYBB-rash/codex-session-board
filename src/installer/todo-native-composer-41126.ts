import {
    annotationSubmission,
    composer41126,
    composerBinding,
    composerSubmission,
    patchComposerFilePicker,
} from "./todo-native-composer.js";
import { patchAnchors } from "./todo-native-renderer.js";

const bindComposer = composerBinding({
    ...composer41126,
    projectFallback: "rS??sJ?.id??rv",
    model: "aS",
    plan: "aC.isPlanMode",
    permissions: {
        mode: "dL",
        profile: "dH",
        override: "dW",
        selection: "dX",
        approval: "dq",
        thread: "rl",
        context: "dR",
    },
});

export function patchComposer41126(source: string): string {
    const editor = 'wS=id.ui?.active===!0&&"synthetic"===id.ui.activation;';
    const bound = patchAnchors(
        source,
        [
            "{state:rf}=rg,rv=",
            '{state:rf}=rg,todoRoute=typeof rf?.codexEnhancerTodoId==="string"?rf.codexEnhancerTodoId:null,rv=',
        ],
        ["let g9=function(e){", "let g9=function(e,todoDraft){"],
        ["J}(nR);ad[308]", "J}(nR,todoRoute);ad[308]"],
        ["let Y=(0,nb.K)(l);f[36]", "let Y=(0,nb.K)(()=>{if(!todoDraft)l()});f[36]"],
        ["let J=(0,nb.K)(r);return f[43]", "let J=(0,nb.K)(()=>{if(!todoDraft)r()});return f[43]"],
        ["i=()=>{if(x&&k&&!N&&!A", "i=()=>{if(!todoDraft&&x&&k&&!N&&!A"],
        ...annotationSubmission("m[28]!==D?(l=async e=>{"),
        ...composerSubmission(composer41126, {
            register: "let vn=(0,nb.K)",
            submit: "n5",
            autoSubmit: "let q=(0,nb.K)(async(a={})=>{let l=",
            targetAnchors: ["submitTarget:fj,submitTargetKey:fO", "submitTarget:fj}),f8"],
        }),
        [editor, editor + bindComposer],
    );
    return patchComposerFilePicker(bound, {
        picker: "vK=function(e){let t,n,l,r,i,d,c,u=(0,a.c)(52),",
        menuHost: "g",
        props: "}({executionTargetCwd:rI.cwd,executionTargetHostId:s4,getAppshot",
    });
}
