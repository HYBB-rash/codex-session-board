import { patchAnchors } from "./todo-native-renderer.js";

export const composerAsset101703 = "852088.50ab00f41d.js";

const bridge = "globalThis.__codexEnhancerTodoNative";

const bindComposer = [
    `if(todoRoute)${bridge}?.bind(todoRoute,{`,
    "accountId:lN.get(j.chatGptAuthenticatedAccountId$),userId:lN.get(j.chatGptAuthenticatedUserId$),",
    "hostId:gE.executionOptions?.hostId??rP.hostId,",
    "projectId:gE.projectAssignment?.projectId??rS??i4?.id??r_??null,",
    "cwd:gE.cwd??null,draftId:lN.get(tE.RH,(0,ej.SN)(lN.value)),",
    'editor:sy.view.dom,sendLabel:sJ.formatMessage({id:"composer.submitButtonTooltip.send",defaultMessage:"Send"}),',
    'settingsReady:lN.value.kind==="new"&&!sa.modelSettings.isLoading,',
    "read:()=>({",
    "text:sy.getText(),persisted:sy.getPersistedText(),document:sy.view.state.doc.toJSON(),",
    "hostId:gE.executionOptions?.hostId??rP.hostId,cwd:gE.cwd??null,",
    "images:lN.get(oc.gy)??[],",
    "files:[...(lN.get(oc.np)?.fileAttachments??[]),...(lN.get(oc.np)?.addedFiles??[])],",
    "settings:{model:aP?.settings?.model??sa.modelSettings.model??null,",
    "effort:aP?.settings?.reasoning_effort??sa.modelSettings.reasoningEffort??null,",
    'mode:mw?"plan":"default",',
    "permission:{mode:mX.permissions.agentMode,profileId:mX.permissions.permissionProfileId,",
    "useOverride:mX.permissions.shouldSendPermissionOverrides,",
    "selection:mX.permissions.permissionSelection,",
    "approvalPolicy:dQ?.approvalPolicy??mX.permissions.permissionSelection?.approvalPolicy??null},",
    'worktree:gE.type==="worktree"?{startingState:gE.startingState??{type:"branch",branchName:f0??"HEAD"},',
    "environmentConfigPath:gE.environmentConfigPath??null}:null}",
    "}),",
    "resetDocument:document=>{const view=sy.view;const state=view.state;",
    "const doc=document?state.schema.nodeFromJSON(document):state.schema.topNodeType.createAndFill();",
    'view.dispatch(state.tr.replaceWith(0,state.doc.content.size,doc.content).setMeta("addToHistory",false));',
    "const current=view.state,plugins=current.plugins,withoutHistory=plugins.filter(plugin=>!/^history(?:\\$|$)/.test(plugin.key));",
    "if(withoutHistory.length!==plugins.length)view.updateState(current.reconfigure({plugins:withoutHistory}).reconfigure({plugins}))},",
    'restoreImages:images=>(0,oc.Rh)(lN,"imageAttachments",images),',
    'restoreFiles:files=>{(0,oc.Rh)(lN,"fileAttachments",[]);(0,oc.Rh)(lN,"addedFiles",files)},',
    'appendFiles:files=>(0,oc.Rh)(lN,"addedFiles",[...(lN.get(oc.np)?.addedFiles??[]),...files]),',
    'restoreMode:mode=>{if((aP?.mode??"default")!==mode)aW(mode)},',
    'restoreWorktree:worktree=>{if(!worktree)return;cc("worktree");(0,oc.Kk)(lN,draft=>{',
    "draft.asyncThreadStartingState=worktree.startingState;",
    "draft.defaultBranchSnapshot=f0??worktree.startingState.branchName})},",
    "restoreModel:(model,effort)=>sa.setModelAndReasoningEffort(model,effort??sa.modelSettings.reasoningEffort,{persistAsDefault:!1}),",
    "restorePermission:permission=>{",
    "if(permission.mode!==dG)todoSetPermissionMode(permission.mode);",
    "if((permission.profileId??null)!==(dX??null))todoSetPermissionProfile(permission.profileId??null)",
    "}",
    "});",
].join("");

function patchFilePicker(source: string) {
    const picker = "vY=function(e){let t,n,l,r,s,d,c,u=(0,a.c)(52),";
    const picked = 'return"local"!==e.executionTargetHostId&&null!=n&&t.push';
    const pickerProps = "}({executionTargetCwd:rP.cwd,executionTargetHostId:di,getAppshot";
    return patchAnchors(
        source,
        [picker, picker.replace("{let", "{const todoPickerId=e.enhancerTodoId;let")],
        [
            picked,
            `if(e.enhancerTodoId&&"local"!==e.executionTargetHostId)t.push({disabled:!1,icon:"paperclip",id:"todo-pick-client-files",label:"从本机添加文件到 TODO",run:()=>${bridge}?.pickFiles(e.enhancerTodoId)});${picked}`,
        ],
        [
            "let m={addPickedFiles:x,appshot:t,executionTargetHostId:f,",
            "let m={enhancerTodoId:todoPickerId,addPickedFiles:x,appshot:t,executionTargetHostId:f,",
        ],
        [pickerProps, pickerProps.replace("{", "{enhancerTodoId:todoRoute,")],
    );
}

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
        [
            "let vd=(0,nx.K)(n3);",
            "let vd=(0,nx.K)((...args)=>{if(!todoRoute)return n3(...args);" +
                'if(args[0]?.followUpGesture!=="primary")return;' +
                `if(${bridge})return ${bridge}.save(todoRoute,sy.view.dom);` +
                'lN.get(W.Id).danger("无法保存 TODO，输入已保留")});',
        ],
        [
            "submitButtonMode:eo,submitTarget:ea}){let el=",
            "submitButtonMode:eo,submitTarget:ea}){if(ea.enhancerTodoId)return false;let el=",
        ],
        [
            "let H=(0,nx.K)(async(a={})=>{let l=",
            "let H=(0,nx.K)(async(a={})=>{if(c.enhancerTodoId)return;let l=",
        ],
        [
            "},submitTarget:gE}),vl=vt,vr=vn,vs=",
            "},submitTarget:todoRoute?{...gE,enhancerTodoId:todoRoute}:gE}),vl=vt,vr=vn,vs=",
        ],
        [
            "let{agentMode:dG,isAgentModeLoading:dV,",
            "let{setAgentMode:todoSetPermissionMode,setPermissionProfileId:todoSetPermissionProfile,agentMode:dG,isAgentModeLoading:dV,",
        ],
        [editor, editor + bindComposer],
    );
    return patchFilePicker(bound);
}
