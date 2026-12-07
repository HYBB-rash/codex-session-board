import { patchAnchors } from "./todo-native-renderer.js";

const bridge = "globalThis.__codexEnhancerTodoNative";

const bindComposer = [
    `if(todoRoute)${bridge}?.bind(todoRoute,{`,
    "accountId:lk.get(j.chatGptAuthenticatedAccountId$),userId:lk.get(j.chatGptAuthenticatedUserId$),",
    "hostId:fj.executionOptions?.hostId??rI.hostId,",
    "projectId:fj.projectAssignment?.projectId??rS??sJ?.id??rv??null,",
    "cwd:fj.cwd??null,draftId:lk.get(tU.RH,(0,ej.SN)(lk.value)),",
    'editor:is.view.dom,sendLabel:iq.formatMessage({id:"composer.submitButtonTooltip.send",defaultMessage:"Send"}),',
    'settingsReady:lk.value.kind==="new"&&!aS.modelSettings.isLoading,',
    "read:()=>({",
    "text:is.getText(),persisted:is.getPersistedText(),document:is.view.state.doc.toJSON(),",
    "hostId:fj.executionOptions?.hostId??rI.hostId,cwd:fj.cwd??null,",
    "images:lk.get(om.gy)??[],",
    "files:[...(lk.get(om.np)?.fileAttachments??[]),...(lk.get(om.np)?.addedFiles??[])],",
    "settings:{model:ay?.settings?.model??aS.modelSettings.model??null,",
    "effort:ay?.settings?.reasoning_effort??aS.modelSettings.reasoningEffort??null,",
    'mode:aC.isPlanMode?"plan":"default",',
    "permission:{mode:dL,profileId:dH,useOverride:dW,selection:dX,",
    "approvalPolicy:dq?.approvalPolicy??dX?.approvalPolicy??null},",
    'worktree:fj.type==="worktree"?{startingState:fj.startingState??{type:"branch",branchName:gV??"HEAD"},',
    "environmentConfigPath:fj.environmentConfigPath??null}:null}",
    "}),",
    "resetDocument:document=>{const view=is.view;const state=view.state;",
    "const doc=document?state.schema.nodeFromJSON(document):state.schema.topNodeType.createAndFill();",
    'view.dispatch(state.tr.replaceWith(0,state.doc.content.size,doc.content).setMeta("addToHistory",false));',
    "const current=view.state,plugins=current.plugins,withoutHistory=plugins.filter(plugin=>!/^history(?:\\$|$)/.test(plugin.key));",
    "if(withoutHistory.length!==plugins.length)view.updateState(current.reconfigure({plugins:withoutHistory}).reconfigure({plugins}))},",
    'restoreImages:images=>(0,om.Rh)(lk,"imageAttachments",images),',
    'restoreFiles:files=>{(0,om.Rh)(lk,"fileAttachments",[]);(0,om.Rh)(lk,"addedFiles",files)},',
    'appendFiles:files=>(0,om.Rh)(lk,"addedFiles",[...(lk.get(om.np)?.addedFiles??[]),...files]),',
    'restoreMode:mode=>{if((ay?.mode??"default")!==mode)aT(mode)},',
    'restoreWorktree:worktree=>{if(!worktree)return;ce("worktree");(0,om.Kk)(lk,draft=>{',
    "draft.asyncThreadStartingState=worktree.startingState;",
    "draft.defaultBranchSnapshot=gV??worktree.startingState.branchName})},",
    "restoreModel:(model,effort)=>aS.setModelAndReasoningEffort(model,effort??aS.modelSettings.reasoningEffort,{persistAsDefault:!1}),",
    `restorePermission:permission=>${bridge}?.setPermission(rl,dR,{mode:permission.mode,profileId:permission.profileId??null})`,
    "});",
].join("");

function patchFilePicker(source: string) {
    const picker = "vK=function(e){let t,n,l,r,i,d,c,u=(0,a.c)(52),";
    const picked = 'return"local"!==e.executionTargetHostId&&null!=n&&t.push';
    const pickerProps = "}({executionTargetCwd:rI.cwd,executionTargetHostId:s4,getAppshot";
    return patchAnchors(
        source,
        [picker, picker.replace("{let", "{const todoPickerId=e.enhancerTodoId;let")],
        [
            picked,
            `if(e.enhancerTodoId&&"local"!==e.executionTargetHostId)t.push({disabled:!1,icon:"paperclip",id:"todo-pick-client-files",label:"从本机添加文件到 TODO",run:()=>${bridge}?.pickFiles(e.enhancerTodoId)});${picked}`,
        ],
        [
            "let m={addPickedFiles:x,appshot:t,executionTargetHostId:g,",
            "let m={enhancerTodoId:todoPickerId,addPickedFiles:x,appshot:t,executionTargetHostId:g,",
        ],
        [pickerProps, pickerProps.replace("{", "{enhancerTodoId:todoRoute,")],
    );
}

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
    return patchFilePicker(bound);
}
