const bridge = "globalThis.__codexEnhancerTodoNative";

function permissionHook(source: string) {
    const context = source.match(
        /\{conversationId:([\w$]+),cwdOverride:[\w$]+,hostId:([\w$]+),inheritDefaultPermissions:[\w$]+\}=e,/,
    );
    const thread = context?.[1];
    const host = context?.[2];
    if (!context || !thread || !host) throw new Error("TODO permission context changed");
    return { context: context[0], thread, host };
}

function withDraftPermission(source: string, selection: RegExp) {
    const { context, thread, host } = permissionHook(source);
    const subscription =
        `todoPermission=(0,todoPermissionReact.useSyncExternalStore)(` +
        `${bridge}?.subscribePermission??(()=>()=>{}),()=>${bridge}?.permission(${thread},${host})),`;
    const mode = source.match(selection);
    const index = mode?.index ?? -1;
    const modePrefix = `,${mode?.[2]}=`;
    const modeStart = source.lastIndexOf(modePrefix, index) + modePrefix.length;
    if (index < 0 || modeStart >= index) throw new Error("TODO permission selection changed");
    const stockMode = source.slice(modeStart, index);
    const scoped = `${source.slice(0, modeStart)}(todoPermission?.mode??(${stockMode}))${source.slice(index)}`;
    return scoped.replace(context, context + subscription);
}

function withDraftProfile(source: string) {
    const stock = source.match(/,([\w$]+)=([\w$]+)\.isSet\?\2\.value:([\w$]+);/);
    const assignment = stock?.index;
    const prefix = `,${stock?.[2]}=`;
    const start = source.lastIndexOf(prefix, assignment) + prefix.length;
    if (assignment === undefined || start >= assignment)
        throw new Error("TODO permission profile changed");
    const current = source.slice(start, assignment);
    return (
        source.slice(0, start) +
        `(todoPermission&&"profileId"in todoPermission?{isSet:!0,value:todoPermission.profileId}:${current})` +
        source.slice(assignment)
    );
}

function withDraftUpdates(source: string) {
    const { thread, host } = permissionHook(source);
    const mode = source.match(/[\w$]+=e=>\{(?=null!=[\w$]+&&[\w$]+\.set\([\w$]+\.R9,)/)?.[0];
    const profile = source.match(
        /[\w$]+=e=>\{(?=[\w$]+\?[\w$]+\(e\):null!=[\w$]+&&\(0,[\w$]+\.V\))/,
    )?.[0];
    if (!mode || !profile) throw new Error("TODO permission setters changed");
    const scope = `${thread},${host}`;
    return source
        .replace(
            mode,
            `${mode}if(${bridge}?.setPermission(${scope},{mode:e,profileId:null}))return;`,
        )
        .replace(profile, `${profile}if(${bridge}?.setPermission(${scope},{profileId:e}))return;`);
}

export function patchTodoPermissions(source: string) {
    return patchPermissions(
        source,
        "zd8w",
        /,([\w$]+)=([\w$]+)\?\?([\w$]+);\("auto"===\2\|\|"granular"===\2\)&&\(\1=[\w$]+\)/,
    );
}

export function patchPermissions261209(source: string) {
    return patchPermissions(
        source,
        "AApV",
        /,(\w+)=(\w+)\?\?\w+;\(0,\w+\.E\)\(\2,"auto","granular"\)&&\(\1=\w+\)/,
    );
}

function patchPermissions(source: string, react: string, selection: RegExp) {
    const start = source.indexOf("iS3i(e,");
    const end = source.indexOf("ek:", start);
    if (start === -1 || end === -1) throw new Error("TODO permission module changed");
    const module = source.slice(start, end);
    const scope = module.match(/^iS3i\(e,\w+,(\w+)\)\{/);
    const requireName = scope?.[1];
    if (!scope || !requireName) throw new Error("TODO permission module loader changed");
    const patched = withDraftUpdates(withDraftProfile(withDraftPermission(module, selection)));
    return (
        source.slice(0, start) +
        patched.replace(
            scope[0],
            `${scope[0]}const todoPermissionReact=${requireName}("${react}");`,
        ) +
        source.slice(end)
    );
}
