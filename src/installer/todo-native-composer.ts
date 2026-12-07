import { patchAnchors } from "./todo-native-renderer.js";

const bridge = "globalThis.__codexEnhancerTodoNative";

export function patchComposerFilePicker(
    source: string,
    { picker, menuHost, props }: { picker: string; menuHost: string; props: string },
): string {
    const picked = 'return"local"!==e.executionTargetHostId&&null!=n&&t.push';
    const menu = `let m={addPickedFiles:x,appshot:t,executionTargetHostId:${menuHost},`;
    return patchAnchors(
        source,
        [picker, picker.replace("{let", "{const todoPickerId=e.enhancerTodoId;let")],
        [
            picked,
            `if(e.enhancerTodoId&&"local"!==e.executionTargetHostId)t.push({disabled:!1,icon:"paperclip",id:"todo-pick-client-files",label:"从本机添加文件到 TODO",run:()=>${bridge}?.pickFiles(e.enhancerTodoId)});${picked}`,
        ],
        [menu, menu.replace("{", "{enhancerTodoId:todoPickerId,")],
        [props, props.replace("{", "{enhancerTodoId:todoRoute,")],
    );
}
