import type { DesktopModules } from "./native-modules.js";
import { recognizedEntry, sidebarBuild } from "./renderer.js";

interface Reader {
    get(atom: unknown, options?: { name: string }): unknown;
}

interface Binding {
    scope: Reader & { watch(check: (reader: Reader) => void): () => void };
    abortController: AbortController;
}

interface Callbacks {
    onError(error: unknown): void;
    onLimit(): void;
    onTakeover(): void;
}

interface Capture {
    takeOver(onlyIfFree: true): Promise<boolean>;
    prepareStreaming(
        surface: "composer",
        context: undefined,
        update: (value: string) => void,
        options: Pick<Callbacks, "onError"> & { onStopRequested(): void },
    ): void;
    start(): Promise<MediaStream>;
    finish(): Promise<string>;
    dispose(): void;
}

type Recorder = new (
    scope: Binding["scope"],
    options: Callbacks & { owner: symbol; chatgpt: true },
) => Capture;

interface VoiceInput {
    signal: AbortSignal;
    recording(stop: () => void): void;
    stopping(): void;
    preview(text: string): void;
}

export type Dictate = (input: VoiceInput) => Promise<string>;

function cached(loader: DesktopModules, id: string, marker: string) {
    const item = loader.c?.[id];
    if (
        !item?.exports ||
        Object.getOwnPropertyDescriptor(item, "id")?.value !== id ||
        !Object.hasOwn(loader.m, id) ||
        !loader.m[id]?.toString().includes(marker)
    )
        throw new Error("原生听写尚未就绪");
    return item.exports;
}

function access(loader: DesktopModules, current: () => boolean) {
    const { l } = cached(loader, "iDH4", "getManagerForHost");
    const getBinding = l as () => Binding;
    const binding = getBinding();
    const { scope, abortController } = binding;
    const { chatGptAuthenticatedUserId$: user, chatGptAuthenticatedAccountId$: workspace } = cached(
        loader,
        "SPnB",
        "chatGptAuthenticatedAccountId$",
    );
    const { G: capability } = cached(loader, "ChYf", "dictation.composer");
    const { appServices } = cached(loader, "GaA7", "setAppServices");
    const services = appServices as {
        dictationStreaming?: object;
        realtimeVoice?: object;
    };
    const { X } = cached(loader, "k7mz", "acquireBeforeActivation");
    const Capture = X as Recorder;
    if (
        !user ||
        !workspace ||
        !capability ||
        !services?.dictationStreaming ||
        !services.realtimeVoice ||
        typeof Capture !== "function"
    )
        return;
    const owner = scope.get(user);
    const accountId = scope.get(workspace);
    function eligible(reader: Reader) {
        const permission = reader.get(capability, { name: "dictation.composer" }) as {
            isCapable?: boolean;
        };
        return (
            permission?.isCapable === true &&
            reader.get(user) === owner &&
            reader.get(workspace) === accountId
        );
    }
    const valid = () =>
        current() && getBinding() === binding && !abortController.signal.aborted && eligible(scope);
    if (!owner || !accountId || !valid()) return;
    return { binding, Capture, eligible, valid };
}

export async function desktopDictation(): Promise<Dictate | undefined> {
    const entry = recognizedEntry();
    if (!entry || sidebarBuild() !== "26.1215.41732") return;
    const src = entry.src;
    const current = () =>
        recognizedEntry() === entry && entry.src === src && sidebarBuild() === "26.1215.41732";
    const loader: DesktopModules = (await import(src)).__webpack_require__;
    return bindDictation(loader, current);
}

export function bindDictation(loader: DesktopModules, current: () => boolean): Dictate | undefined {
    const native = access(loader, current);
    if (native) return (input) => record(native, input);
    return;
}

type Native = NonNullable<ReturnType<typeof access>>;

async function record({ binding, Capture, eligible, valid }: Native, input: VoiceInput) {
    const { scope, abortController } = binding;
    const signal = AbortSignal.any([input.signal, abortController.signal]);
    if (!valid() || signal.aborted) throw new Error("当前无法听写");
    let resolve!: (text: string) => void;
    let reject!: (error: Error) => void;
    const result = new Promise<string>((accept, decline) => {
        resolve = accept;
        reject = decline;
    });
    let retired = false;
    let ready = false;
    let finishing = false;
    const listeners = new AbortController();
    function fail(reason?: unknown) {
        reject(reason instanceof Error ? reason : new Error("听写已中断"));
    }
    const abort = () => fail();
    const capture = new Capture(scope, {
        owner: Symbol("sticky"),
        chatgpt: true,
        onError: fail,
        onTakeover: abort,
        onLimit: stop,
    });
    function stop() {
        if (retired || finishing) return;
        if (!ready) return abort();
        finishing = true;
        input.stopping();
        void Promise.resolve()
            .then(() => capture.finish())
            .then(resolve, fail);
    }
    async function start() {
        if (!valid() || signal.aborted) return abort();
        if (!(await capture.takeOver(true)))
            return fail(new DOMException("麦克风正在使用中", "NotReadableError"));
        if (retired || !valid() || signal.aborted) return abort();
        capture.prepareStreaming(
            "composer",
            undefined,
            (text) => {
                if (!retired && !signal.aborted && valid()) input.preview(text);
            },
            { onError: fail, onStopRequested: stop },
        );
        const stream = await capture.start();
        if (retired || !valid() || signal.aborted) return abort();
        for (const track of stream.getTracks())
            track.addEventListener("ended", abort, { once: true, signal: listeners.signal });
        ready = true;
        input.recording(stop);
    }
    let detach: (() => void) | undefined;
    try {
        signal.addEventListener("abort", abort, { once: true });
        detach = scope.watch((reader) => {
            if (!eligible(reader)) abort();
        });
        void start().catch(fail);
        const transcript = await result;
        if (!valid() || signal.aborted || typeof transcript !== "string")
            throw new Error("听写已中断");
        return transcript;
    } finally {
        retired = true;
        signal.removeEventListener("abort", abort);
        listeners.abort();
        try {
            capture.dispose();
        } finally {
            detach?.();
        }
    }
}
