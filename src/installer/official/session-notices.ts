import type { EntryTransform } from "../asar.js";

export function patchAnchors(source: string, ...replacements: (readonly [string, string])[]) {
    for (const [anchor, replacement] of replacements) {
        const offset = source.indexOf(anchor);
        if (offset === -1 || offset !== source.lastIndexOf(anchor))
            throw new Error("Session notice renderer anchor changed");
        source = source.slice(0, offset) + replacement + source.slice(offset + anchor.length);
    }
    return source;
}

const writerConflictEvent = JSON.stringify("codex-enhancer:session-writer-conflict");

function patchResumeNotice(source: string, anchor: string, update: string, host: string) {
    const publish = `document.dispatchEvent(new CustomEvent(${writerConflictEvent},{detail:{threadId:e,hostId:${host}}}))`;
    return patchAnchors(source, [anchor, anchor.replace(update, `${update},${publish}`)]);
}

function patchWriterConflictToast(source: string): string {
    const callout =
        'return v[9]===Symbol.for("react.memo_cache_sentinel")?' +
        '(i=(0,r.jsx)(u.A,{id:"localConversation.writerConflict.title"';
    const render =
        ',v[16]!==P||v[17]!==I||v[18]!==h||v[19]!==p?(g=(0,r.jsx)(A.l,{Icon:E.A,layout:"warningCallout",' +
        'primaryCtaColor:"ghostActive",role:"alert",stackOnNarrow:!0,title:i,content:d,primaryCtaText:m,' +
        'isPrimaryCtaDisabled:P,onPrimaryCtaClick:I,secondaryCtaColor:"ghostActive",secondaryCtaText:h,' +
        "isSecondaryCtaDisabled:P,onSecondaryCtaClick:p}),v[16]=P,v[17]=I,v[18]=h,v[19]=p,v[20]=g):g=v[20],g";
    const toast = [
        "const toaster=(0,l._U)(R.Id),actions=(0,o.useRef)(null),instance=(0,o.useId)();",
        "(0,o.useLayoutEffect)(()=>{",
        "actions.current=P?null:{retry:I,branch:p};",
        "return()=>{actions.current=null}",
        "},[P,I,p]);",
        "(0,o.useEffect)(()=>{",
        "let notice;",
        "const show=()=>{notice=toaster.warning(i,{",
        'id:w==null?"writer-conflict-"+instance:"resume-task-error-"+w,',
        "description:d,duration:0,hasCloseButton:false,",
        "primaryAction:{label:m,onClick:()=>actions.current?.retry()},",
        "secondaryAction:h?{label:h,onClick:()=>actions.current?.branch()}:undefined",
        "})};",
        "const report=({detail})=>{if(w!=null&&detail?.threadId===w&&detail.hostId===b.get(f.qX,w))show()};",
        "show();",
        `document.addEventListener(${writerConflictEvent},report);`,
        `return()=>{document.removeEventListener(${writerConflictEvent},report);notice.close()}`,
        "},[toaster,M.key,w,instance,i,d,m,h,b]);",
        "return null",
    ].join("");
    return patchAnchors(
        source,
        [
            "function aV(e){let t,n,a,i,d,m,h,p,g,v=(0,s.c)(21),",
            "function aV(e){let t,n,a,i,d,m,h,p,v=(0,s.c)(16),",
        ],
        [callout, callout.slice("return ".length)],
        [render, `;${toast}`],
    );
}

export const macSessionNoticeEntries: readonly EntryTransform[] = [
    [
        "webview/assets/async/383809.738f03015b.js",
        (input) =>
            Buffer.from(
                patchResumeNotice(
                    patchWriterConflictToast(input.toString()),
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
