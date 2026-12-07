import type { EntryTransform } from "../asar.js";
import { patchAnchors } from "../todo-native-renderer.js";

function patchWriterConflictToast(input: Buffer): Buffer {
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
        "const notice=toaster.warning(i,{",
        'id:"writer-conflict-"+M.key+"-"+(w??instance),',
        "description:d,duration:0,hasCloseButton:false,",
        "primaryAction:{label:m,onClick:()=>actions.current?.retry()},",
        "secondaryAction:h?{label:h,onClick:()=>actions.current?.branch()}:undefined",
        "});return()=>notice.close()",
        "},[toaster,M.key,w,instance,i,d,m,h]);",
        "return null",
    ].join("");
    return Buffer.from(
        patchAnchors(
            input.toString(),
            [
                "function aV(e){let t,n,a,i,d,m,h,p,g,v=(0,s.c)(21),",
                "function aV(e){let t,n,a,i,d,m,h,p,v=(0,s.c)(16),",
            ],
            [callout, callout.slice("return ".length)],
            [render, `;${toast}`],
        ),
    );
}

export const macSessionNoticeEntries: readonly EntryTransform[] = [
    ["webview/assets/async/383809.738f03015b.js", patchWriterConflictToast],
];
