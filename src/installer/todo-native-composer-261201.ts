import { composerBinding41126, patchComposerFilePicker } from "./todo-native-composer.js";
import { patchAnchors } from "./todo-native-renderer.js";

const bridge = "globalThis.__codexEnhancerTodoNative";

const bindComposer = composerBinding41126({
    projectFallback: "rv??sJ?.id??rS",
    model: "todoModel",
    plan: "uH",
    permissions: { state: "mt.permissions", mode: "dL", profile: "dH", approval: "dq" },
});

function patchSubmission(source: string) {
    const directSubmit = 'l=async e=>{let t="artifact-annotation-direct-submit"';
    return patchAnchors(
        source,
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
        [
            "},submitTarget:fj}),f8=",
            "},submitTarget:todoRoute?{...fj,enhancerTodoId:todoRoute}:fj}),f8=",
        ],
        [
            "m[28]!==D?(l=async e=>{",
            "m[28]!==D||m.todoRoute!==todoRoute?(m.todoRoute=todoRoute,l=async e=>{",
        ],
        [directSubmit, directSubmit.replace("{let", "{if(todoRoute)return;let")],
    );
}

export function patchComposer261201(source: string): string {
    const editor = 'wS=id.ui?.active===!0&&"synthetic"===id.ui.activation;';
    const permission = "let{agentMode:dL,hasThreadPermissions:dN,";
    const bound = patchAnchors(
        source,
        [
            "let mt=tx,mn=",
            'const todoRoute=typeof rf?.codexEnhancerTodoId==="string"?rf.codexEnhancerTodoId:null;let mt=tx,mn=',
        ],
        ["let g9=function(e){", "let g9=function(e,todoDraft){"],
        ["J}(nR);ad[308]", "J}(nR,todoRoute);ad[308]"],
        ["let Y=(0,nb.K)(l);f[36]", "let Y=(0,nb.K)(()=>{if(!todoDraft)l()});f[36]"],
        ["let J=(0,nb.K)(r);return f[43]", "let J=(0,nb.K)(()=>{if(!todoDraft)r()});return f[43]"],
        [
            permission,
            "let{setAgentMode:todoSetPermissionMode,setPermissionProfileId:todoSetPermissionProfile," +
                permission.slice("let{".length),
        ],
        [editor, `${editor}const todoModel=(0,pA.aU)(rl);${bindComposer}`],
    );
    return patchComposerFilePicker(patchSubmission(bound), {
        picker: "vK=function(e){let t,n,l,r,i,d,c,u=(0,a.c)(52),",
        menuHost: "g",
        props: "}({executionTargetCwd:rI.cwd,executionTargetHostId:s4,getAppshot",
    });
}
