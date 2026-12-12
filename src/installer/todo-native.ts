import { type EntryTransform, patchEntries, readEntry, withArchive } from "./asar.js";
import {
    RPM_41126_ASAR_SHA256,
    RPM_50957_ASAR_SHA256,
    RPM_101703_ASAR_SHA256,
    SENTINEL,
} from "./constants.js";
import { requireCompatibleBuild } from "./official-rpm.js";
import { todoNativeBootSource } from "./todo-native-bridge.js";
import {
    composerBinding,
    composerSubmission,
    patchComposerFilePicker,
} from "./todo-native-composer.js";
import { patchComposer41126 } from "./todo-native-composer-41126.js";
import { composerAsset101703, patchComposer101703 } from "./todo-native-composer-101703.js";
import { patchComposer261201 } from "./todo-native-composer-261201.js";
import { patchComposer261209 } from "./todo-native-composer-261209.js";
import { patchPermissions261209, patchTodoPermissions } from "./todo-native-permissions.js";
import {
    patchAnchors,
    prepareSplitTodoRenderer,
    splitTodoRenderers,
} from "./todo-native-renderer.js";
import {
    patchEnvironment261209,
    patchMode261209,
    patchModel261209,
} from "./todo-native-settings-261209.js";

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

function declareNativeDraft(state: string, assign: string) {
    const owner = `${state}.codexEnhancerTodoId`;
    return (source: string) =>
        patchAnchors(source, [
            `null!=${state}.sitePreviewDraft&&(${assign})`,
            `null!=${state}.sitePreviewDraft&&(${assign},null!=${owner}&&${bridge}?.expectDraft(${owner},${state}.homeDraftClientThreadId))`,
        ]);
}

const declareNativeDraft101703 = declareNativeDraft("U", "U.homeDraftClientThreadId=e.get(b.RH,x)");
const declareNativeDraft41126 = declareNativeDraft("H", "H.homeDraftClientThreadId=e.get(w.RH,M)");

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

const composer = {
    store: "lz",
    target: "gW",
    fallbackHost: "rO",
    projectFallback: "r_??dp?.id??rF",
    draftKey: 'tK.RH,"new-conversation"',
    editor: "iq",
    intl: "sa",
    draft: "aG",
    model: "ig",
    plan: "hL",
    attachments: "ov",
    branch: "gn",
    setMode: "aJ",
    setWorkspace: "cI",
    permissions: { state: "ft.permissions", mode: "d7", profile: "ct", approval: "ce" },
};
const bindComposer = composerBinding(composer);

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
        ...composerSubmission(composer, {
            register: "let vx=(0,nM.K)",
            submit: "on",
            autoSubmit: "let q=(0,nM.K)(async(a={})=>{let l=",
            targetAnchors: ["},submitTarget:gW}),vf=vu,vg=vm,vv="],
        }),
        [
            "let{agentMode:d7,isAgentModeLoading:d8,",
            "let{setAgentMode:todoSetPermissionMode,setPermissionProfileId:todoSetPermissionProfile,agentMode:d7,isAgentModeLoading:d8,",
        ],
        [editor, editor + bindComposer],
    );
    return patchComposerFilePicker(bound, {
        picker: "v7=function(e){let t,n,l,r,i,d,c,u=(0,a.c)(52),",
        menuHost: "f",
        props: "}({executionTargetCwd:rO.cwd,executionTargetHostId:dC,getAppshot",
    });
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
    ["400187.31a2f0e760.js", patchEnvironment, declareNativeDraft101703],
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
    ["710843.7bdff36723.js", patchEnvironment, declareNativeDraft41126],
    ["763128.03ff805402.js", patchModel],
    ["784418.b4d5e8bd9a.js", patchTodoPermissions],
    ["816708.633a6d3bc7.js", patchComposer41126],
    ["887074.b10126b9e6.js", patchTodoPermissions],
    ["906577.b13e08ab51.js", patchTodoPermissions],
    ["960832.bdf2e3f37a.js", patchMode],
] as const;

function assets261209(build: 21633 | 22210 | 32027, workspace: string): readonly TodoAsyncAsset[] {
    const latest = build === 32027;
    return [
        [
            latest ? "586229.c7c82fb943.js" : "586229.4add0d99e1.js",
            patchComposer261209(latest ? 32027 : 21633),
        ],
        [workspace, patchEnvironment261209, declareNativeDraft41126],
        ["103037.175637bec5.js", patchMode261209, patchModel261209],
        ["113485.bc478bfe7e.js", patchPermissions261209],
        ["118736.5a369a0434.js", patchPermissions261209],
        ["119439.6953df47b4.js", patchModel261209],
        ["160267.d92bbe942a.js", patchPermissions261209],
        ["194415.cb2bcbcbd7.js", patchMode261209],
        [build === 21633 ? "453616.dc8ca13b7f.js" : "579485.015c552ac7.js", patchPermissions261209],
        ["587241.3eb48298d4.js", patchModel261209],
        ["644320.5b5128c002.js", patchModel261209],
        ["676662.45b69577a1.js", patchMode261209, patchPermissions261209],
        ["688167.8c4d21496c.js", patchMode261209],
        ["834271.5735bcd185.js", patchMode261209],
        ["952451.a79e2d5966.js", patchPermissions261209],
        ["962706.9224023523.js", patchMode261209],
        ["97032.ed50e09d5b.js", patchModel261209],
        ["984894.93d8b9f089.js", patchMode261209],
        ["990328.1f86335014.js", patchPermissions261209],
    ];
}

const rpmRenderers = (
    [
        [21633, "348410.f9b642d3b6.js", "448563.8b5cc75d62.js"],
        [22210, "348410.4632351aa0.js", "448563.5012a60e1f.js"],
        [32027, "348410.676ed1a9f4.js", "448563.bcb3a3cdfd.js"],
    ] as const
).map(([id, boot, workspace]) => {
    const { archiveSha256, rendererSha256 } = requireCompatibleBuild(`26.1209.${id}`);
    return {
        archiveSha256,
        rendererSha256,
        bootEntry: `webview/assets/${boot}`,
        assets: assets261209(id, workspace),
    };
});

export function rpmTodoRenderer(hash: string) {
    const spec = rpmRenderers.find(({ rendererSha256 }) => rendererSha256 === hash);
    return spec && { bootEntry: spec.bootEntry, entries: () => todoAsyncEntries(spec.assets) };
}

const splitBuilds = new Map<
    string,
    {
        build: keyof typeof splitTodoRenderers;
        assets: readonly TodoAsyncAsset[];
        rendererSha256?: string;
        bootEntry?: string;
    }
>([
    ...rpmRenderers.map(
        ({ archiveSha256, ...renderer }) => [archiveSha256, { ...renderer, build: 41126 }] as const,
    ),
    [RPM_101703_ASAR_SHA256, { build: 101703, assets: splitAsyncAssets }],
    [RPM_41126_ASAR_SHA256, { build: 41126, assets: splitAsyncAssets41126 }],
    [
        "0562462c29e1a46bf5a1932d048eb3a9fa975fadb5d09bbadb8ac43d64f5f2f4",
        {
            build: 101703,
            assets: splitAsyncAssets,
            rendererSha256: "7ac4b2140b75b73e8cd573bd058e244098099cf3c1e78d1a534dcf00ae8a4b60",
        },
    ],
    [
        "21dec494a78eafd78dee4ea1e73305b91fc7745d53ebc7bd9d362ad014f381bc",
        {
            build: 41126,
            assets: splitAsyncAssets41126,
            rendererSha256: "8f6c9a479c7ebd76b7e488d6cf0aefb8483000479108cf29a81b70f830437d31",
        },
    ],
] as const);

export function linuxTodoEntries261201(): EntryTransform[] {
    return todoAsyncEntries(splitAsyncAssets41126);
}

const macAssets = new Map<string, TodoAsyncAsset>([
    [composerAsset101703, ["852088.3d517e9177.js", patchComposer101703]],
    ["400187.31a2f0e760.js", ["400187.2ef54b8a93.js", patchEnvironment]],
    ["719845.61e9ad22a6.js", ["719845.cab377efad.js", patchMode, patchTodoPermissions]],
]);

export function macTodoEntries(): EntryTransform[] {
    return todoAsyncEntries(splitAsyncAssets.map((asset) => macAssets.get(asset[0]) ?? asset));
}

const macAssets261201 = new Map<string, TodoAsyncAsset>([
    ["479879.559aa6551d.js", ["479879.45f1bdf9c0.js", patchMode, patchTodoPermissions]],
    ["710843.7bdff36723.js", ["710843.f4148803f3.js", patchEnvironment]],
    ["816708.633a6d3bc7.js", ["816708.7f0cfc0176.js", patchComposer261201]],
]);

export function macTodoEntries261201(): EntryTransform[] {
    return todoAsyncEntries(
        splitAsyncAssets41126.map((asset) => macAssets261201.get(asset[0]) ?? asset),
    );
}

type TodoAsyncAsset = readonly [string, ...Array<(source: string) => string>];

function todoAsyncEntries(asyncEntries: readonly TodoAsyncAsset[]): EntryTransform[] {
    return asyncEntries.map(([entry, ...patches]) => [
        `webview/assets/async/${entry}`,
        (input) => Buffer.from(patches.reduce((source, patch) => patch(source), input.toString())),
    ]);
}

function todoNativeEntries(
    asyncEntries: Parameters<typeof todoAsyncEntries>[0],
    bootPath: string,
    rendererSha256: string,
    isolatedDrafts: boolean,
): EntryTransform[] {
    const boot = Buffer.from(todoNativeBootSource(rendererSha256, isolatedDrafts));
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
        originalHash === RPM_50957_ASAR_SHA256
            ? todoNativeEntries(asyncAssets, bootEntry, originalHash, false)
            : [];
    const layout = splitBuilds.get(originalHash);
    const config = layout && splitTodoRenderers[layout.build];
    const rendererSha256 = layout?.rendererSha256 ?? config?.sha256;
    const split =
        layout && config && rendererSha256
            ? prepareSplitTodoRenderer(
                  archive,
                  layout.build,
                  todoNativeEntries(
                      layout.assets,
                      layout.bootEntry ?? config.bootEntry,
                      rendererSha256,
                      true,
                  ),
                  rendererSha256,
              )
            : undefined;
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
