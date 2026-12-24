import type { messages } from "../core.js";

type Catalog = Parameters<typeof messages>[0];

export function commandIssues<const C extends Catalog>(text: ReturnType<typeof messages<C>>) {
    return <K extends keyof C>(...args: Parameters<typeof text<K>>) =>
        Object.assign(new Error(text<K>(...args)), { issue: args[0] });
}
