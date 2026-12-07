import { composerBinding41126, patchComposerFilePicker } from "./todo-native-composer.js";
import { patchAnchors } from "./todo-native-renderer.js";

const bridge = "globalThis.__codexEnhancerTodoNative";

const bindComposer = composerBinding41126({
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
        [
            "let vn=(0,nb.K)(n5);",
            "let vn=(0,nb.K)((...args)=>{if(!todoRoute)return n5(...args);" +
                'if(args[0]?.followUpGesture!=="primary")return;' +
                `if(${bridge})return ${bridge}.save(todoRoute,is.view.dom);` +
                'lk.get(W.Id).danger("无法保存 TODO，输入已保留")});',
        ],
        [
            "submitButtonMode:eo,submitTarget:ea}){let el=",
            "submitButtonMode:eo,submitTarget:ea}){if(ea.enhancerTodoId)return false;let el=",
        ],
        [
            "let q=(0,nb.K)(async(a={})=>{let l=",
            "let q=(0,nb.K)(async(a={})=>{if(c.enhancerTodoId)return;let l=",
        ],
        ...["submitTarget:fj,submitTargetKey:fO", "submitTarget:fj}),f8"].map(
            (anchor) =>
                [
                    anchor,
                    anchor.replace(":fj", ":todoRoute?{...fj,enhancerTodoId:todoRoute}:fj"),
                ] as const,
        ),
        [editor, editor + bindComposer],
    );
    return patchComposerFilePicker(bound, {
        picker: "vK=function(e){let t,n,l,r,i,d,c,u=(0,a.c)(52),",
        menuHost: "g",
        props: "}({executionTargetCwd:rI.cwd,executionTargetHostId:s4,getAppshot",
    });
}
