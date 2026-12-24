import { type FedoraWindowApi, fedoraWindowApis } from "./fedora-modules.js";
import { type DesktopModules, loadedExports } from "./native-modules.js";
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

type LoginState = {
    authMethod?: string;
    authLoading?: boolean;
    accountLoading?: boolean;
    hasChatGptToken?: boolean;
    authenticatedAccountId?: string;
    accountId?: string;
    userId?: string;
};

function signedIn(login: LoginState | undefined, user: unknown, account: unknown) {
    return (
        login?.authMethod === "chatgpt" &&
        !login.authLoading &&
        !login.accountLoading &&
        login.hasChatGptToken !== false &&
        login.userId === user &&
        login.authenticatedAccountId === account &&
        login.accountId === account
    );
}

function modules(loader: DesktopModules, profile: FedoraWindowApi) {
    const checks: (() => boolean)[] = [];
    function cached(id: string, names: string[], ...markers: string[]) {
        const factory = loader.m[id];
        const item = loadedExports(loader, id);
        if (!Object.hasOwn(loader.m, id) || !factory || !item) return;
        const source = factory.toString();
        if (!markers.every((marker) => source.includes(marker))) return;
        const exports = Object.fromEntries(names.map((key) => [key, item[key]]));
        const intact = () =>
            names.every((key) => Object.hasOwn(item, key) && item[key] === exports[key]);
        checks.push(
            () => loader.m[id] === factory && loadedExports(loader, id) === item && intact(),
        );
        return exports;
    }
    const { dictation, ids } = profile;
    if (!dictation) return;
    const environment = cached(ids.iDH4 ?? "iDH4", ["l"], "getManagerForHost");
    const identity = cached(
        ids.SPnB ?? "SPnB",
        ["P", "chatGptAuthenticatedUserId$", "chatGptAuthenticatedAccountId$"],
        "chatGptAuthenticatedAccountId$",
        "chatGptAuthenticatedUserId$",
    );
    const permission = cached(dictation.capability, ["G"], "dictation.composer");
    const host = cached(dictation.services, ["appServices"], "setAppServices");
    const recorder = cached(
        dictation.recorder,
        ["X"],
        "acquireBeforeActivation",
        "prepareStreaming(",
        "streamingStart",
    );
    if (!environment || !identity || !permission || !host || !recorder) return;
    const { l: getBinding } = environment;
    const {
        P: auth,
        chatGptAuthenticatedUserId$: user,
        chatGptAuthenticatedAccountId$: workspace,
    } = identity;
    const { G: capability } = permission;
    const { appServices } = host;
    const { X } = recorder;
    if (
        !auth ||
        !user ||
        !workspace ||
        !capability ||
        typeof getBinding !== "function" ||
        !compatible(X, appServices)
    )
        return;
    const bound = () => checks.every((check) => check());
    return {
        auth,
        user,
        workspace,
        capability,
        getBinding: getBinding as () => Binding,
        Capture: X,
        bound,
    };
}

function compatible(recorder: unknown, appServices: unknown): recorder is Recorder {
    const services = appServices as {
        dictationStreaming?: { connect?: unknown };
        realtimeVoice?: { acquireMicrophone?: unknown };
    };
    return (
        typeof services?.dictationStreaming?.connect === "function" &&
        typeof services.realtimeVoice?.acquireMicrophone === "function" &&
        typeof recorder === "function" &&
        ["start", "finish", "prepareStreaming", "takeOver", "dispose"].every(
            (key) => typeof recorder.prototype?.[key] === "function",
        )
    );
}

function access(loader: DesktopModules, build: string, current: () => boolean) {
    const api = fedoraWindowApis.get(build);
    if (!api?.dictation || !current()) return;
    const parts = modules(loader, api);
    if (!parts) return;
    const { auth, user, workspace, capability, getBinding, Capture, bound } = parts;
    const binding = getBinding();
    const { scope, abortController } = binding;
    const userId = scope.get(user);
    const accountId = scope.get(workspace);
    if (typeof userId !== "string" || !userId || typeof accountId !== "string" || !accountId)
        return;
    function eligible(reader: Reader) {
        const login = reader.get(auth) as LoginState | undefined;
        if (
            !signedIn(login, userId, accountId) ||
            reader.get(user) !== userId ||
            reader.get(workspace) !== accountId
        )
            return false;
        const permission = reader.get(capability, { name: "dictation.composer" }) as {
            isCapable?: boolean;
        };
        return permission?.isCapable === true;
    }
    const valid = () =>
        current() &&
        bound() &&
        getBinding() === binding &&
        !abortController.signal.aborted &&
        eligible(scope);
    if (!valid()) return;
    return { binding, Capture, eligible, valid, account: { userId, accountId } };
}

export async function desktopDictation(): Promise<Dictate | undefined> {
    const entry = recognizedEntry();
    const build = sidebarBuild();
    if (!entry || !fedoraWindowApis.get(build)?.dictation) return;
    const src = entry.src;
    const current = () =>
        recognizedEntry() === entry && entry.src === src && sidebarBuild() === build;
    const loader: DesktopModules = (await import(src)).__webpack_require__;
    return bindDictation(loader, build, current);
}

export function bindDictation(
    loader: DesktopModules,
    build: string,
    current: () => boolean,
): Dictate | undefined {
    const native = access(loader, build, current);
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
