import { patchAnchors } from "./todo-native-renderer.js";

const bridge = "globalThis.__codexEnhancerTodoNative";

type Permissions = {
    mode: string;
    profile: string;
    approval: string;
} & ({ state: string } | { override: string; selection: string; thread: string; context: string });

interface ComposerBindings {
    auth?: string;
    store: string;
    target: string;
    fallbackHost: string;
    projectFallback: string;
    draftKey: string;
    editor: string;
    intl: string;
    draft: string;
    model: string;
    plan: string;
    attachments: string;
    branch: string;
    setMode: string;
    setWorkspace: string;
    permissions: Permissions;
}

function composerPermissions({ mode, profile, approval, ...source }: Permissions) {
    if ("state" in source) {
        const { state } = source;
        return {
            read: `mode:${state}.agentMode,profileId:${state}.permissionProfileId,useOverride:${state}.shouldSendPermissionOverrides,approvalPolicy:${approval}?.approvalPolicy??${state}.permissionSelection?.approvalPolicy??null`,
            restore:
                `permission=>{if(permission.mode!==${mode})todoSetPermissionMode(permission.mode);` +
                `if((permission.profileId??null)!==(${profile}??null))todoSetPermissionProfile(permission.profileId??null)}`,
        };
    }
    const { override, selection, thread, context } = source;
    return {
        read: `mode:${mode},profileId:${profile},useOverride:${override},approvalPolicy:${approval}?.approvalPolicy??${selection}?.approvalPolicy??null`,
        restore: `permission=>${bridge}?.setPermission(${thread},${context},{mode:permission.mode,profileId:permission.profileId??null})`,
    };
}

export function composerBinding({
    auth = "j",
    store,
    target,
    fallbackHost,
    projectFallback,
    draftKey,
    editor,
    intl,
    draft,
    model,
    plan,
    attachments,
    branch,
    setMode,
    setWorkspace,
    permissions,
}: ComposerBindings): string {
    const host = `${target}.executionOptions?.hostId??${fallbackHost}.hostId`;
    const addedFiles = `${store}.get(${attachments}.np)?.addedFiles??[]`;
    const saveAttachments = `(0,${attachments}.Rh)(${store},`;
    const permission = composerPermissions(permissions);
    return [
        `if(todoRoute)${bridge}?.bind(todoRoute,{`,
        `accountId:${store}.get(${auth}.chatGptAuthenticatedAccountId$),userId:${store}.get(${auth}.chatGptAuthenticatedUserId$),`,
        `hostId:${host},projectId:${target}.projectAssignment?.projectId??${projectFallback}??null,`,
        `cwd:${target}.cwd??null,draftId:${store}.get(${draftKey}),`,
        `editor:${editor}.view.dom,sendLabel:${intl}.formatMessage({id:"composer.submitButtonTooltip.send",defaultMessage:"Send"}),`,
        `settingsReady:${store}.value.kind==="new"&&!${model}.modelSettings.isLoading,`,
        `read:()=>({text:${editor}.getText(),persisted:${editor}.getPersistedText(),document:${editor}.view.state.doc.toJSON(),`,
        `hostId:${host},cwd:${target}.cwd??null,images:${store}.get(${attachments}.gy)??[],`,
        `files:[...(${store}.get(${attachments}.np)?.fileAttachments??[]),...(${addedFiles})],`,
        `settings:{model:${draft}?.settings?.model??${model}.modelSettings.model??null,`,
        `effort:${draft}?.settings?.reasoning_effort??${model}.modelSettings.reasoningEffort??null,`,
        `mode:${plan}?"plan":"default",permission:{${permission.read}},`,
        `worktree:${target}.type==="worktree"?{startingState:${target}.startingState??{type:"branch",branchName:${branch}??"HEAD"},`,
        `environmentConfigPath:${target}.environmentConfigPath??null}:null}}),`,
        `resetDocument:document=>{const view=${editor}.view;const state=view.state;`,
        "const doc=document?state.schema.nodeFromJSON(document):state.schema.topNodeType.createAndFill();",
        'view.dispatch(state.tr.replaceWith(0,state.doc.content.size,doc.content).setMeta("addToHistory",false));',
        "const current=view.state,plugins=current.plugins,withoutHistory=plugins.filter(plugin=>!/^history(?:\\$|$)/.test(plugin.key));",
        "if(withoutHistory.length!==plugins.length)view.updateState(current.reconfigure({plugins:withoutHistory}).reconfigure({plugins}))},",
        `restoreImages:images=>${saveAttachments}"imageAttachments",images),`,
        `restoreFiles:files=>{${saveAttachments}"fileAttachments",[]);${saveAttachments}"addedFiles",files)},`,
        `appendFiles:files=>${saveAttachments}"addedFiles",[...(${addedFiles}),...files]),`,
        `restoreMode:mode=>{if((${draft}?.mode??"default")!==mode)${setMode}(mode)},`,
        `restoreWorktree:worktree=>{if(!worktree)return;${setWorkspace}("worktree");(0,${attachments}.Kk)(${store},draft=>{`,
        "draft.asyncThreadStartingState=worktree.startingState;",
        `draft.defaultBranchSnapshot=${branch}??worktree.startingState.branchName})},`,
        `restoreModel:(model,effort)=>${model}.setModelAndReasoningEffort(model,effort??${model}.modelSettings.reasoningEffort,{persistAsDefault:!1}),`,
        `restorePermission:${permission.restore}});`,
    ].join("");
}

export const composer41126 = {
    store: "lk",
    target: "fj",
    fallbackHost: "rI",
    draftKey: "tU.RH,(0,ej.SN)(lk.value)",
    editor: "is",
    intl: "iq",
    draft: "ay",
    attachments: "om",
    branch: "gV",
    setMode: "aT",
    setWorkspace: "ce",
};

interface SubmissionAnchors {
    register: string;
    submit: string;
    autoSubmit: string;
    targetAnchors: string[];
}

export function composerSubmission(
    { editor, store, target }: Pick<ComposerBindings, "editor" | "store" | "target">,
    { register, submit, autoSubmit, targetAnchors }: SubmissionAnchors,
): Array<readonly [string, string]> {
    const eligibility = "submitButtonMode:eo,submitTarget:ea}){let el=";
    const targetValue = `:todoRoute?{...${target},enhancerTodoId:todoRoute}:${target}`;
    return [
        [
            `${register}(${submit});`,
            `${register}((...args)=>{if(!todoRoute)return ${submit}(...args);` +
                'if(args[0]?.followUpGesture!=="primary")return;' +
                `if(${bridge})return ${bridge}.save(todoRoute,${editor}.view.dom);` +
                `${store}.get(W.Id).danger("无法保存 TODO，输入已保留")});`,
        ],
        [eligibility, eligibility.replace("{let", "{if(ea.enhancerTodoId)return false;let")],
        [autoSubmit, autoSubmit.replace("{let", "{if(c.enhancerTodoId)return;let")],
        ...targetAnchors.map(
            (anchor) => [anchor, anchor.replace(`:${target}`, targetValue)] as const,
        ),
    ];
}

export function annotationSubmission(memoTail: string): Array<readonly [string, string]> {
    const submit = 'l=async e=>{let t="artifact-annotation-direct-submit"';
    return [
        [memoTail, memoTail.replace("?(l=", "||m.todoRoute!==todoRoute?(m.todoRoute=todoRoute,l=")],
        [submit, submit.replace("{let", "{if(todoRoute)return;let")],
    ];
}

export function patchComposerFilePicker(
    source: string,
    {
        picker,
        menuHost,
        props,
        menu,
    }: { picker: string; menuHost: string; props: string; menu?: string },
): string {
    const picked = 'return"local"!==e.executionTargetHostId&&null!=n&&t.push';
    const menuAnchor =
        menu ?? `let m={addPickedFiles:x,appshot:t,executionTargetHostId:${menuHost},`;
    return patchAnchors(
        source,
        [picker, picker.replace("{let", "{const todoPickerId=e.enhancerTodoId;let")],
        [
            picked,
            `if(e.enhancerTodoId&&"local"!==e.executionTargetHostId)t.push({disabled:!1,icon:"paperclip",id:"todo-pick-client-files",label:"从本机添加文件到 TODO",run:()=>${bridge}?.pickFiles(e.enhancerTodoId)});${picked}`,
        ],
        [menuAnchor, menuAnchor.replace("{", "{enhancerTodoId:todoPickerId,")],
        [props, props.replace("{", "{enhancerTodoId:todoRoute,")],
    );
}
