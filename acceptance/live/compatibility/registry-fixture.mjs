const shapes = { shortcut: 3, dispatch: 3, active: 2, backup: 1, register: 3 };
export const functions = {
    shortcut: 'function(e,t,n){return act(e,t,"keyboard_shortcut",n)}',
    dispatch: "function(e,t,n){return act(e,void 0,t,n)}",
    active: "function(e,t){return m.get(e)?.some(({isActive:f})=>f(t))===!0}",
    backup: "function(e){return fallback.has(e)}",
    register: `function(e,t,{isActive:f,priority:p="normal"}){
        let i={handler:t,isActive:f,priority:p},a=m.get(e)??[];
        return a.push(i),m.set(e,a),()=>{let t=m.get(e);if(!t)return;
        let n=t.lastIndexOf(i);-1!==n&&(t.splice(n,1),0===t.length&&m.delete(e))}
    }`,
};

export function sample(previous, overrides = {}) {
    const table = { ...functions, ...overrides };
    const entries = Object.entries(table).map(([k, fn]) =>
        previous ? `${k}0:${fn.replaceAll("m.", "r.")}` : `${k}:${fn}`,
    );
    const shape = Object.fromEntries(
        Object.keys(table).map((k) => [previous ? `${k}0` : k, shapes[k] ?? 3]),
    );
    return {
        id: "registry",
        shape,
        source: `function(e,t,n){n.d(t,{},{${entries.join(",")}})}`,
    };
}
