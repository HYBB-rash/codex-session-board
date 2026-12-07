import { type EntryTransform, patchEntries, readEntry, withArchive } from "./asar.js";
import {
    RPM_41126_ASAR_SHA256,
    RPM_50957_ASAR_SHA256,
    RPM_101703_ASAR_SHA256,
    SENTINEL,
} from "./constants.js";
import { todoNativeBootSource } from "./todo-native-bridge.js";
import { patchComposer41126 } from "./todo-native-composer-41126.js";
import { composerAsset101703, patchComposer101703 } from "./todo-native-composer-101703.js";
import { patchComposer261201 } from "./todo-native-composer-261201.js";
import { patchTodoPermissions } from "./todo-native-permissions.js";
import { patchAnchors, prepareSplitTodoRenderer } from "./todo-native-renderer.js";

const bootEntry = "webview/assets/348410.74c471ad5c.js";
const bridge = "globalThis.__codexEnhancerTodoNative";

function patchModel(source: string): string {
    const marker = source.indexOf("modelSettingsPersistAsDefault:");
    const start = marker - 1100;
    const snippet = source.slice(start, marker);
    const setter = [...snippet.matchAll(/=\s*async\((\w+),(\w+),(\w+)\)=>\{(?=\(0,\w+\.OS\))/g)].at(
        -1,
    );
    const assignment = snippet.match(/,([\w$]+)=([\w$]+)&&([\w$]+)\?\.persistAsDefault===!1/);
    const isDraft = assignment?.[2];
    const options = setter?.[3];
    if (!setter || !isDraft || !options || assignment?.[3] !== options)
        throw new Error("TODO model setter changed");
    const offset = start + setter.index + setter[0].length;
    const guard = `const todoModelOptions=${bridge}?.model(${isDraft},${options});if(todoModelOptions===null)return!1;${options}=todoModelOptions??${options};`;
    return source.slice(0, offset) + guard + source.slice(offset);
}

function patchEnvironment(source: string) {
    const entry = 'nn0H:(function(e,t,n){var r=n("QosV")';
    const selection = "g=y(c,l),_=(0,i.Ul)(null==g?void 0:v)??{},";
    const update = "U=e=>{null!=g&&f.set(v,t=>({...t,[g]:e}))}";
    const reset = "a=()=>{if(null==g)return;let e=`${l}:`;f.set(v";
    return patchAnchors(
        source,
        [entry, entry.replace("var r=", 'const todoEnvironmentReact=n("zd8w");var r=')],
        [
            selection,
            "g=y(c,l),todoSaved=(0,i.Ul)(null==g?void 0:v)??{}," +
                `todoEnvironment=todoEnvironmentReact.useSyncExternalStore(${bridge}?.subscribePermission??(()=>()=>{}),()=>${bridge}?.environment(l,c)),` +
                "_=todoEnvironment===void 0?todoSaved:{...todoSaved,[g]:todoEnvironment},",
        ],
        [update, update.replace("{null", `{if(${bridge}?.setEnvironment(l,c,e))return;null`)],
        [reset, reset.replace("{if", `{if(${bridge}?.setEnvironment(l,c,null))return;if`)],
    );
}

function patchMode(source: string) {
    const start = source.search(/\bV7vi\(e,t,\w+\)\{/);
    const module = source.slice(start, start + 4100);
    const entry = module.match(/^V7vi\(e,t,(\w+)\)\{/);
    const thread = module.match(/,(\w+)=void 0===e\?null:e,/);
    const saved = module.match(/(\w+)=\(0,\w+\.Ul\)\(\w+\._\)/);
    if (!entry || !thread || !saved) throw new Error("TODO collaboration mode changed");
    const setter = `async e=>{if(${thread[1]}){try{await `;
    const updated = patchAnchors(
        module,
        [entry[0], `${entry[0]}const todoModeReact=${entry[1]}("zd8w");`],
        [
            saved[0],
            `todoSavedMode=${saved[0].split("=")[1]},${saved[1]}=todoModeReact.useSyncExternalStore(` +
                `${bridge}?.subscribePermission??(()=>()=>{}),()=>${bridge}?.mode(${thread[1]}))??todoSavedMode`,
        ],
        [setter, setter.replace("{if", `{if(${bridge}?.setMode(${thread[1]},e))return;if`)],
    );
    return source.slice(0, start) + updated + source.slice(start + module.length);
}

function bindComposer(): string {
    return [
        `if(todoRoute)${bridge}?.bind(todoRoute,{`,
        "accountId:lz.get(j.chatGptAuthenticatedAccountId$),userId:lz.get(j.chatGptAuthenticatedUserId$),",
        "hostId:gW.executionOptions?.hostId??rO.hostId,",
        "projectId:gW.projectAssignment?.projectId??r_??dp?.id??rF??null,",
        'cwd:gW.cwd??null,draftId:lz.get(tK.RH,"new-conversation"),',
        'editor:iq.view.dom,sendLabel:sa.formatMessage({id:"composer.submitButtonTooltip.send",defaultMessage:"Send"}),',
        'settingsReady:lz.value.kind==="new"&&!ig.modelSettings.isLoading,',
        "read:()=>({",
        "text:iq.getText(),persisted:iq.getPersistedText(),document:iq.view.state.doc.toJSON(),",
        "hostId:gW.executionOptions?.hostId??rO.hostId,cwd:gW.cwd??null,",
        "images:lz.get(ov.gy)??[],",
        "files:[...(lz.get(ov.np)?.fileAttachments??[]),...(lz.get(ov.np)?.addedFiles??[])],",
        "settings:{model:aG?.settings?.model??ig.modelSettings.model??null,",
        "effort:aG?.settings?.reasoning_effort??ig.modelSettings.reasoningEffort??null,",
        'mode:hL?"plan":"default",',
        "permission:{mode:ft.permissions.agentMode,profileId:ft.permissions.permissionProfileId,",
        "useOverride:ft.permissions.shouldSendPermissionOverrides,",
        "selection:ft.permissions.permissionSelection,",
        "approvalPolicy:ce?.approvalPolicy??ft.permissions.permissionSelection?.approvalPolicy??null},",
        'worktree:gW.type==="worktree"?{startingState:gW.startingState??{type:"branch",branchName:gn??"HEAD"},',
        "environmentConfigPath:gW.environmentConfigPath??null}:null}",
        "}),",
        "resetDocument:document=>{const view=iq.view;const state=view.state;",
        "const doc=document?state.schema.nodeFromJSON(document):state.schema.topNodeType.createAndFill();",
        'view.dispatch(state.tr.replaceWith(0,state.doc.content.size,doc.content).setMeta("addToHistory",false));',
        "const current=view.state,plugins=current.plugins,withoutHistory=plugins.filter(plugin=>!/^history(?:\\$|$)/.test(plugin.key));",
        "if(withoutHistory.length!==plugins.length)view.updateState(current.reconfigure({plugins:withoutHistory}).reconfigure({plugins}))},",
        'restoreImages:images=>(0,ov.Rh)(lz,"imageAttachments",images),',
        'restoreFiles:files=>{(0,ov.Rh)(lz,"fileAttachments",[]);(0,ov.Rh)(lz,"addedFiles",files)},',
        'appendFiles:files=>(0,ov.Rh)(lz,"addedFiles",[...(lz.get(ov.np)?.addedFiles??[]),...files]),',
        'restoreMode:mode=>{if((aG?.mode??"default")!==mode)aJ(mode)},',
        'restoreWorktree:worktree=>{if(!worktree)return;cI("worktree");(0,ov.Kk)(lz,draft=>{',
        "draft.asyncThreadStartingState=worktree.startingState;",
        "draft.defaultBranchSnapshot=gn??worktree.startingState.branchName})},",
        "restoreModel:(model,effort)=>ig.setModelAndReasoningEffort(model,effort??ig.modelSettings.reasoningEffort,{persistAsDefault:!1}),",
        "restorePermission:permission=>{",
        "if(permission.mode!==d7)todoSetPermissionMode(permission.mode);",
        "if((permission.profileId??null)!==(ct??null))todoSetPermissionProfile(permission.profileId??null)",
        "}",
        "});",
    ].join("");
}

function patchComposer(source: string): string {
    const editor = 'wq=iW.ui?.active===!0&&"synthetic"===iW.ui.activation;';
    const bound = patchAnchors(
        source,
        [
            "let ft=tC,fu=",
            'const todoRoute=typeof rP?.codexEnhancerTodoId==="string"?rP.codexEnhancerTodoId:null;let ft=tC,fu=',
        ],
        ["let gf=function(e){", "let gf=function(e,todoDraft){"],
        ["Y}(nB);ak[311]", "Y}(nB,todoRoute);ak[311]"],
        ["let Q=(0,nM.K)(l);g[36]", "let Q=(0,nM.K)(()=>{if(!todoDraft)l()});g[36]"],
        ["let Y=(0,nM.K)(r);return g[42]", "let Y=(0,nM.K)(()=>{if(!todoDraft)r()});return g[42]"],
        [
            "let vx=(0,nM.K)(on);",
            "let vx=(0,nM.K)((...args)=>{if(!todoRoute)return on(...args);" +
                'if(args[0]?.followUpGesture!=="primary")return;' +
                `if(${bridge})return ${bridge}.save(todoRoute,iq.view.dom);` +
                'lz.get(W.Id).danger("无法保存 TODO，输入已保留")});',
        ],
        [
            "submitButtonMode:eo,submitTarget:ea}){let el=",
            "submitButtonMode:eo,submitTarget:ea}){if(ea.enhancerTodoId)return false;let el=",
        ],
        [
            "let q=(0,nM.K)(async(a={})=>{let l=",
            "let q=(0,nM.K)(async(a={})=>{if(c.enhancerTodoId)return;let l=",
        ],
        [
            "},submitTarget:gW}),vf=vu,vg=vm,vv=",
            "},submitTarget:todoRoute?{...gW,enhancerTodoId:todoRoute}:gW}),vf=vu,vg=vm,vv=",
        ],
        [
            "let{agentMode:d7,isAgentModeLoading:d8,",
            "let{setAgentMode:todoSetPermissionMode,setPermissionProfileId:todoSetPermissionProfile,agentMode:d7,isAgentModeLoading:d8,",
        ],
        [editor, editor + bindComposer()],
    );
    return patchFilePicker(bound);
}

function patchFilePicker(source: string): string {
    const picker = "v7=function(e){let t,n,l,r,i,d,c,u=(0,a.c)(52),";
    const picked = 'return"local"!==e.executionTargetHostId&&null!=n&&t.push';
    const pickerProps = "}({executionTargetCwd:rO.cwd,executionTargetHostId:dC,getAppshot";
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

export function supportsTodoNative(originalHash: string): boolean {
    return originalHash === RPM_50957_ASAR_SHA256 || splitBuilds.has(originalHash);
}

export function hasStartupLoader(file: string, entry: string): boolean {
    return withArchive(file, (archive) => readEntry(archive, entry).includes(SENTINEL));
}

const asyncAssets = [
    ["993845.5743eb1d3a.js", patchComposer],
    ["49792.2797e14fe9.js", patchEnvironment],
    ["164925.2d4f802116.js", patchModel],
    ["27917.a4f79f283a.js", patchModel],
    ["323817.f45fc96b8f.js", patchModel],
    ["415411.bda2cbb186.js", patchModel, patchTodoPermissions],
    ["463588.e829239993.js", patchModel],
    ["615696.830ee74f68.js", patchModel, patchMode],
    ["619115.480029849c.js", patchModel],
    ["122975.3dc2da5ba4.js", patchMode],
    ["268134.9d35b4d545.js", patchMode, patchTodoPermissions],
    ["29761.7576f54133.js", patchMode, patchTodoPermissions],
    ["404622.36b46eef77.js", patchMode],
    ["691806.73cf1c59ae.js", patchMode],
    ["209295.0d5d4181ef.js", patchTodoPermissions],
    ["209592.2f558565f3.js", patchTodoPermissions],
    ["510437.774f99d12d.js", patchTodoPermissions],
    ["634554.f9bae82dc1.js", patchTodoPermissions],
    ["662827.f0e915b961.js", patchTodoPermissions],
    ["887074.1b23f2c72c.js", patchTodoPermissions],
    ["904989.f9f45e137d.js", patchTodoPermissions],
] as const;

const splitAsyncAssets = [
    [composerAsset101703, patchComposer101703],
    ["141651.98470cfbe9.js", patchMode],
    ["286750.f6f4909ba8.js", patchTodoPermissions],
    ["29761.a3d1dd8daf.js", patchMode, patchTodoPermissions],
    ["309286.db61741d07.js", patchTodoPermissions],
    ["32118.2318861222.js", patchModel],
    ["323817.60d4a53aeb.js", patchModel],
    ["400187.31a2f0e760.js", patchEnvironment],
    ["415411.fd75d508ad.js", patchModel, patchTodoPermissions],
    ["447770.b229062b60.js", patchModel],
    ["463588.152b9cf58f.js", patchModel],
    ["55740.5474d8e8a7.js", patchMode],
    ["641634.4ab67e22d7.js", patchTodoPermissions],
    ["665167.82dd59cc3c.js", patchMode],
    ["719845.61e9ad22a6.js", patchMode, patchTodoPermissions],
    ["781213.264b417808.js", patchModel],
    ["79584.579e004c8f.js", patchTodoPermissions],
    ["806683.b5a585f6a3.js", patchMode],
    ["899663.58ec75c2f8.js", patchMode],
    ["912741.5a17c972df.js", patchMode],
    ["940956.775ec0097a.js", patchModel],
    ["973480.1425930fc6.js", patchMode],
] as const;

const splitAsyncAssets41126 = [
    ["222344.a1204cc5d5.js", patchMode],
    ["281314.c19ff2e2cb.js", patchModel],
    ["295258.ba9598ecdb.js", patchMode],
    ["29761.08e8f15b62.js", patchMode, patchTodoPermissions],
    ["37803.b4a469d949.js", patchMode],
    ["415411.6fd03822b1.js", patchModel, patchTodoPermissions],
    ["463588.5b734e25f2.js", patchModel],
    ["479879.559aa6551d.js", patchMode, patchTodoPermissions],
    ["596781.3f273d602b.js", patchMode, patchModel],
    ["612580.081f18a973.js", patchMode],
    ["653889.3e46c2d08c.js", patchModel],
    ["710843.7bdff36723.js", patchEnvironment],
    ["763128.03ff805402.js", patchModel],
    ["784418.b4d5e8bd9a.js", patchTodoPermissions],
    ["816708.633a6d3bc7.js", patchComposer41126],
    ["887074.b10126b9e6.js", patchTodoPermissions],
    ["906577.b13e08ab51.js", patchTodoPermissions],
    ["960832.bdf2e3f37a.js", patchMode],
] as const;

const splitBuilds = new Map<
    string,
    {
        build: 101703 | 41126;
        assets: Parameters<typeof todoAsyncEntries>[0];
        boot: string;
    }
>([
    [
        RPM_101703_ASAR_SHA256,
        { build: 101703, assets: splitAsyncAssets, boot: "348410.e9ea667b94.js" },
    ],
    [
        RPM_41126_ASAR_SHA256,
        { build: 41126, assets: splitAsyncAssets41126, boot: "348410.72fffc68ce.js" },
    ],
] as const);

export function linuxTodoEntries261201(): EntryTransform[] {
    return todoAsyncEntries(splitAsyncAssets41126);
}

const macAssets = new Map<string, string>([
    [composerAsset101703, "852088.3d517e9177.js"],
    ["400187.31a2f0e760.js", "400187.2ef54b8a93.js"],
    ["719845.61e9ad22a6.js", "719845.cab377efad.js"],
]);

export function macTodoEntries(): EntryTransform[] {
    const assets = splitAsyncAssets.map(
        ([entry, ...patches]) => [macAssets.get(entry) ?? entry, ...patches] as const,
    );
    return todoAsyncEntries(assets);
}

export function macTodoEntries261201(): EntryTransform[] {
    return todoAsyncEntries([
        ["222344.a1204cc5d5.js", patchMode],
        ["281314.c19ff2e2cb.js", patchModel],
        ["295258.ba9598ecdb.js", patchMode],
        ["29761.08e8f15b62.js", patchMode, patchTodoPermissions],
        ["37803.b4a469d949.js", patchMode],
        ["415411.6fd03822b1.js", patchModel, patchTodoPermissions],
        ["463588.5b734e25f2.js", patchModel],
        ["479879.45f1bdf9c0.js", patchMode, patchTodoPermissions],
        ["596781.3f273d602b.js", patchMode, patchModel],
        ["612580.081f18a973.js", patchMode],
        ["653889.3e46c2d08c.js", patchModel],
        ["710843.f4148803f3.js", patchEnvironment],
        ["763128.03ff805402.js", patchModel],
        ["784418.b4d5e8bd9a.js", patchTodoPermissions],
        ["816708.7f0cfc0176.js", patchComposer261201],
        ["887074.b10126b9e6.js", patchTodoPermissions],
        ["906577.b13e08ab51.js", patchTodoPermissions],
        ["960832.bdf2e3f37a.js", patchMode],
    ]);
}

function todoAsyncEntries(
    asyncEntries: readonly (readonly [string, ...Array<(source: string) => string>])[],
): EntryTransform[] {
    return asyncEntries.map(([entry, ...patches]) => [
        `webview/assets/async/${entry}`,
        (input) => Buffer.from(patches.reduce((source, patch) => patch(source), input.toString())),
    ]);
}

function todoNativeEntries(
    asyncEntries: Parameters<typeof todoAsyncEntries>[0],
    bootPath: string,
): EntryTransform[] {
    const boot = Buffer.from(todoNativeBootSource());
    return [...todoAsyncEntries(asyncEntries), [bootPath, (input) => Buffer.concat([boot, input])]];
}

export function patchStartupArchive(
    archive: string,
    entry: string,
    loader: Buffer,
    originalHash: string,
    mode: "copy" | "in-place",
): Buffer | undefined {
    if (mode === "copy" && hasStartupLoader(archive, entry)) return undefined;
    const nativeEntries =
        originalHash === RPM_50957_ASAR_SHA256 ? todoNativeEntries(asyncAssets, bootEntry) : [];
    const layout = splitBuilds.get(originalHash);
    const split =
        layout &&
        prepareSplitTodoRenderer(
            archive,
            layout.build,
            todoNativeEntries(layout.assets, `webview/assets/${layout.boot}`),
        );
    const [startup] = patchEntries(
        archive,
        [
            [
                entry,
                (current) => {
                    const bytes = Buffer.concat([
                        loader,
                        split ? split.patchStartup(current) : current,
                    ]);
                    if (mode === "copy" && !bytes.includes(SENTINEL))
                        throw new Error("loader sentinel was not written into the startup entry");
                    return bytes;
                },
            ],
            ...nativeEntries,
        ],
        split?.directory,
    );
    return startup;
}
