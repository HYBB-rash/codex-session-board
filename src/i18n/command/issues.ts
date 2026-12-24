import type { messages } from "../core.js";

type Catalog = Parameters<typeof messages>[0];

const causes = new WeakMap<Error, readonly unknown[]>();

export function commandCause(error: unknown) {
    return error instanceof Error ? causes.get(error) : undefined;
}

export function commandIssues<const C extends Catalog>(
    text: ReturnType<typeof messages<C>>,
    scope?: string,
) {
    return <K extends keyof C>(...args: Parameters<typeof text<K>>) => {
        const error = Object.assign(new Error(text<K>(...args)), { issue: args[0] });
        causes.set(error, [scope, ...args]);
        return error;
    };
}
