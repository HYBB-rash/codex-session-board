import { archiveCheckIssue } from "../../i18n/command/archiveCheck.js";
import type { EntryTransform } from "../asar.js";

export function patchAnchors(source: string, ...replacements: (readonly [string, string])[]) {
    for (const [anchor, replacement] of replacements) {
        const offset = source.indexOf(anchor);
        if (offset === -1 || offset !== source.lastIndexOf(anchor))
            throw archiveCheckIssue("anchor");
        source = source.slice(0, offset) + replacement + source.slice(offset + anchor.length);
    }
    return source;
}

const writerConflictEvent = JSON.stringify("codex-enhancer:session-writer-conflict");

function patchResumeNotice(source: string, anchor: string, update: string, host: string) {
    const publish = `document.dispatchEvent(new CustomEvent(${writerConflictEvent},{detail:{threadId:e,hostId:${host}}}))`;
    return patchAnchors(source, [anchor, anchor.replace(update, `${update},${publish}`)]);
}

const previousCallout = {
    head: "function aV(e){let t,n,a,i,d,m,h,p,",
    message: "u.A",
    bindings: "o,(0,l._U)(R.Id),M.key,w,b,f.qX,d,m,I,p",
    render:
        ',v[16]!==P||v[17]!==I||v[18]!==h||v[19]!==p?(g=(0,r.jsx)(A.l,{Icon:E.A,layout:"warningCallout",' +
        'primaryCtaColor:"ghostActive",role:"alert",stackOnNarrow:!0,title:i,content:d,primaryCtaText:m,' +
        'isPrimaryCtaDisabled:P,onPrimaryCtaClick:I,secondaryCtaColor:"ghostActive",secondaryCtaText:h,' +
        "isSecondaryCtaDisabled:P,onSecondaryCtaClick:p}),v[16]=P,v[17]=I,v[18]=h,v[19]=p,v[20]=g):g=v[20],g",
};

const currentCallout = {
    head: "function aJ(e){let t,n,a,i,u,d,h,f,",
    message: "m.A",
    bindings: "c,M.get(q.Id),k.key,b,M,y.qX,u,d,w,f",
    render:
        ',v[16]!==P||v[17]!==w||v[18]!==h||v[19]!==f?(g=(0,r.jsx)(L.l,{Icon:W.A,layout:"warningCallout",' +
        'primaryCtaColor:"ghostActive",role:"alert",stackOnNarrow:!0,title:i,content:u,primaryCtaText:d,' +
        'isPrimaryCtaDisabled:P,onPrimaryCtaClick:w,secondaryCtaColor:"ghostActive",secondaryCtaText:h,' +
        "isSecondaryCtaDisabled:P,onSecondaryCtaClick:f}),v[16]=P,v[17]=w,v[18]=h,v[19]=f,v[20]=g):g=v[20],g",
};

function patchWriterConflictToast(
    source: string,
    { head, message, bindings, render }: typeof currentCallout,
) {
    const callout =
        'return v[9]===Symbol.for("react.memo_cache_sentinel")?' +
        `(i=(0,r.jsx)(${message},{id:"localConversation.writerConflict.title"`;
    const toast = [
        `const [react,toaster,route,thread,scope,host,description,label,retry,branch]=[${bindings}];`,
        "const actions=react.useRef(null),instance=react.useId();",
        "react.useLayoutEffect(()=>{",
        "actions.current=P?null:{retry,branch};",
        "return()=>{actions.current=null}",
        "},[P,retry,branch]);",
        "react.useEffect(()=>{",
        "let notice;",
        "const show=()=>{notice=toaster.warning(i,{",
        'id:thread==null?"writer-conflict-"+instance:"resume-task-error-"+thread,',
        "description,duration:0,hasCloseButton:false,",
        "primaryAction:{label,onClick:()=>actions.current?.retry()},",
        "secondaryAction:h?{label:h,onClick:()=>actions.current?.branch()}:undefined",
        "})};",
        "const report=({detail})=>{if(thread!=null&&detail?.threadId===thread&&detail.hostId===scope.get(host,thread))show()};",
        "show();",
        `document.addEventListener(${writerConflictEvent},report);`,
        `return()=>{document.removeEventListener(${writerConflictEvent},report);notice.close()}`,
        "},[toaster,route,thread,instance,i,description,label,h,scope,host]);",
        "return null",
    ].join("");
    return patchAnchors(
        source,
        [`${head}g,v=(0,s.c)(21),`, `${head}v=(0,s.c)(16),`],
        [callout, callout.slice("return ".length)],
        [render, `;${toast}`],
    );
}

const previousEntries: readonly EntryTransform[] = [
    [
        "webview/assets/async/383809.738f03015b.js",
        (input) =>
            Buffer.from(
                patchResumeNotice(
                    patchWriterConflictToast(input.toString(), previousCallout),
                    "B&&(ey.current?.close(),ey.current=null,eu(e)),L||",
                    "eu(e)",
                    "i",
                ),
            ),
    ],
    [
        "webview/assets/async/841524.9f1f150888.js",
        (input) =>
            Buffer.from(
                patchResumeNotice(
                    input.toString(),
                    "U&&(ey.current?.close(),ey.current=null,ec(e)),E||",
                    "ec(e)",
                    "r",
                ),
            ),
    ],
];

const currentEntries: readonly EntryTransform[] = [
    [
        "webview/assets/async/126753.6e69b8e2d3.js",
        (input) =>
            Buffer.from(
                patchResumeNotice(
                    patchWriterConflictToast(input.toString(), currentCallout),
                    "q&&(ey.current?.close(),ey.current=null,eu(e)),_||",
                    "eu(e)",
                    "a",
                ),
            ),
    ],
    [
        "webview/assets/async/81954.4aebb15fb0.js",
        (input) =>
            Buffer.from(
                patchResumeNotice(
                    input.toString(),
                    "U&&(ey.current?.close(),ey.current=null,ec(e)),F||",
                    "ec(e)",
                    "r",
                ),
            ),
    ],
];

export const macNoticeRenderers = [
    {
        rendererHash: "b6a93f6112445258f41c4b1b629bf8af689b76f89d9541e104f5060d70c8a2a1",
        bootEntry: "webview/assets/348410.747e20d74f.js",
        entries: previousEntries,
    },
    {
        rendererHash: "a2f3c118a012a47870f97351c6d2375cdceff0c477a45e439a3bca4814cb11e1",
        bootEntry: "webview/assets/348410.ea3d945f39.js",
        entries: currentEntries,
    },
] as const;
