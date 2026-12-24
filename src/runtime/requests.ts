interface PendingResult<Value, Owner> {
    owner: Owner;
    timer: ReturnType<typeof setTimeout>;
    resolve(value: Value): void;
    reject(error: unknown): void;
}

export async function whileActive<Value>(
    signal: AbortSignal | undefined,
    work: () => Promise<Value>,
): Promise<Value> {
    if (!signal) return work();
    signal.throwIfAborted();
    let abort!: () => void;
    const stopped = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
    });
    signal.addEventListener("abort", abort, { once: true });
    try {
        const result = await Promise.race([work(), stopped]);
        signal.throwIfAborted();
        return result;
    } finally {
        signal.removeEventListener("abort", abort);
    }
}

export function afterDelay(
    signal: AbortSignal | undefined,
    milliseconds: number,
    work: () => void,
) {
    signal?.throwIfAborted();
    const cancel = () => window.clearTimeout(timer);
    const timer = window.setTimeout(() => {
        signal?.removeEventListener("abort", cancel);
        if (!signal?.aborted) work();
    }, milliseconds);
    signal?.addEventListener("abort", cancel, { once: true });
}

type RequestFailure = string | (() => Error);

function requestError(failure: RequestFailure) {
    return typeof failure === "string" ? new Error(failure) : failure();
}

const expiredRequests = new WeakSet<Error>();

function requestTimeout(message: RequestFailure) {
    const error = requestError(message);
    expiredRequests.add(error);
    return error;
}

export function isRequestTimeout(error: unknown) {
    return error instanceof Error && expiredRequests.has(error);
}

export async function withTimeout<Value>(
    work: Promise<Value>,
    milliseconds: number,
    message: RequestFailure,
    signal?: AbortSignal,
) {
    let cancel: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
    };
    try {
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(requestTimeout(message)), milliseconds);
            if (!signal) return;
            cancel = () => {
                clear();
                reject(signal.reason);
            };
            if (signal.aborted) cancel();
            else signal.addEventListener("abort", cancel, { once: true });
        });
        const result = await Promise.race([work, timeout]);
        signal?.throwIfAborted();
        return result;
    } finally {
        if (cancel) signal?.removeEventListener("abort", cancel);
        clear();
    }
}

export function serialQueue() {
    let tail: Promise<unknown> = Promise.resolve();
    return <Value>(work: () => Promise<Value>) => {
        const operation = tail.then(work);
        tail = operation.catch(() => undefined);
        return operation;
    };
}

export async function withInFlight<Key, Value>(active: Set<Key>, key: Key, work: () => Value) {
    active.add(key);
    try {
        return await work();
    } finally {
        active.delete(key);
    }
}

export function pendingRequests<Key, Value, Owner = undefined>(
    sendError: (error: unknown) => unknown = (error) => error,
) {
    const pending = new Map<Key, PendingResult<Value, Owner>>();

    function take(key: Key, matches?: (owner: Owner) => boolean) {
        const job = pending.get(key);
        if (!job || (matches && !matches(job.owner))) return;
        clearTimeout(job.timer);
        pending.delete(key);
        return job;
    }

    function reject(key: Key, error: unknown) {
        take(key)?.reject(error);
    }

    function request(
        key: Key,
        owner: Owner,
        timeoutMs: number,
        timeout: RequestFailure,
        send: () => void,
    ) {
        return new Promise<Value>((resolve, rejectPromise) => {
            const timer = setTimeout(() => reject(key, requestTimeout(timeout)), timeoutMs);
            pending.set(key, { owner, timer, resolve, reject: rejectPromise });
            try {
                send();
            } catch (error) {
                reject(key, sendError(error));
            }
        });
    }

    function cancel(message: RequestFailure, matches: (owner: Owner) => boolean = () => true) {
        for (const [key, { owner }] of pending)
            if (matches(owner)) reject(key, requestError(message));
    }

    return { request, take, reject, cancel };
}
