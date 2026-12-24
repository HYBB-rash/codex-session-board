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
    readonly streamingStart: Promise<void> | null;
    finish(options: { finalizePendingCapture: boolean }): Promise<string>;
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

let recording = false;

async function record(native: Native, input: VoiceInput) {
    if (recording) throw new DOMException("麦克风正在使用中", "NotReadableError");
    recording = true;
    try {
        return await captureSpeech(native, input);
    } finally {
        recording = false;
    }
}

async function captureSpeech({ binding, Capture, eligible, valid }: Native, input: VoiceInput) {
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
    let prepared = false;
    let finishing = false;
    const listeners = new AbortController();
    function fail(reason?: unknown) {
        if (retired) return;
        retired = true;
        reject(reason instanceof Error ? reason : new Error("听写已中断"));
    }
    const abort = () => fail();
    function current() {
        try {
            if (!retired && !signal.aborted && valid()) return true;
        } catch (error) {
            fail(error);
        }
        abort();
        return false;
    }
    const capture = new Capture(scope, {
        owner: Symbol("sticky"),
        chatgpt: true,
        onError: fail,
        onTakeover: abort,
        onLimit: stop,
    });
    function stop(finalizePendingCapture = false) {
        if (finishing || !current()) return;
        if (!prepared) return abort();
        finishing = true;
        input.stopping();
        if (current()) {
            try {
                void capture.finish({ finalizePendingCapture }).then(resolve, fail);
            } catch (error) {
                fail(error);
            }
        }
    }
    async function start() {
        if (!current()) return;
        if (!(await capture.takeOver(true)))
            return fail(new DOMException("麦克风正在使用中", "NotReadableError"));
        if (!current()) return;
        capture.prepareStreaming(
            "composer",
            undefined,
            (text) => {
                if (current()) input.preview(text);
            },
            { onError: fail, onStopRequested: () => stop(true) },
        );
        prepared = true;
        if (!current()) return;
        await waitForAudio(await capture.start());
    }
    async function waitForAudio(stream: MediaStream) {
        if (!current() || finishing) return;
        for (const track of stream.getTracks()) {
            if (track.readyState === "ended") return abort();
            track.addEventListener("ended", abort, { once: true, signal: listeners.signal });
        }
        if (!capture.streamingStart) return abort();
        await capture.streamingStart;
        if (!current() || finishing) return;
        input.recording(stop);
    }
    let detach: (() => void) | undefined;
    try {
        signal.addEventListener("abort", abort, { once: true });
        detach = scope.watch((reader) => {
            try {
                if (!eligible(reader)) abort();
            } catch (error) {
                fail(error);
            }
        });
        void start().catch(fail);
        const transcript = await result;
        if (!current() || typeof transcript !== "string") throw new Error("听写已中断");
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
