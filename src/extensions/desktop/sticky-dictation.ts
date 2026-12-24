import { sha256Hex } from "../encoding.js";
import { type FedoraWindowApi, fedoraWindowApis } from "./fedora-modules.js";
import { accountKey } from "./identity.js";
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
    level?(value: number): void;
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
    function owner(reader: Reader = scope) {
        const login = reader.get(auth) as LoginState | undefined;
        const userId = reader.get(user);
        const accountId = reader.get(workspace);
        if (
            typeof userId !== "string" ||
            !userId ||
            typeof accountId !== "string" ||
            !accountId ||
            !signedIn(login, userId, accountId)
        )
            return;
        const permission = reader.get(capability, { name: "dictation.composer" }) as {
            isCapable?: boolean;
        };
        if (
            permission?.isCapable !== true ||
            abortController.signal.aborted ||
            !current() ||
            !bound() ||
            getBinding() !== binding
        )
            return;
        return accountKey({ userId, accountId });
    }
    return { binding, Capture, owner };
}

interface Subscription {
    accountScope: string;
    signal: AbortSignal;
    update(dictate: Dictate | undefined): void;
}

export async function desktopDictation(board: Subscription) {
    const entry = recognizedEntry();
    const build = sidebarBuild();
    if (!entry || !fedoraWindowApis.get(build)?.dictation || board.signal.aborted) return;
    const src = entry.src;
    const current = () =>
        recognizedEntry() === entry && entry.src === src && sidebarBuild() === build;
    const loader: DesktopModules = (await import(src)).__webpack_require__;
    return bindDictation(loader, build, current, board);
}

export async function bindDictation(
    loader: DesktopModules,
    build: string,
    current: () => boolean,
    board: Subscription,
) {
    if (board.signal.aborted) return;
    const native = access(loader, build, current);
    if (!native) return;
    const { binding, Capture, owner } = native;
    const signal = AbortSignal.any([board.signal, binding.abortController.signal]);
    if (signal.aborted) return;
    let grant: { key: string; controller: AbortController } | undefined;
    function retire() {
        if (!grant) return;
        grant.controller.abort();
        grant = undefined;
        board.update(undefined);
    }
    async function offer(key: string, controller: AbortController) {
        const valid = () => !signal.aborted && !controller.signal.aborted && owner() === key;
        try {
            if ((await sha256Hex(key)) !== board.accountScope || !valid()) return;
            board.update((input) =>
                record(
                    { binding, Capture, valid },
                    {
                        ...input,
                        signal: AbortSignal.any([input.signal, controller.signal]),
                    },
                ),
            );
        } catch {
            if (controller === grant?.controller) retire();
        }
    }
    let pending: Promise<void> | undefined;
    const detach = binding.scope.watch((reader) => {
        try {
            const key = owner(reader);
            if (key === grant?.key) return;
            retire();
            if (!key || signal.aborted) return;
            grant = { key, controller: new AbortController() };
            pending = offer(key, grant.controller);
        } catch {
            retire();
        }
    });
    const close = () => {
        retire();
        detach();
    };
    if (signal.aborted) close();
    else signal.addEventListener("abort", close, { once: true });
    await pending;
}

interface Native {
    binding: Binding;
    Capture: Recorder;
    valid(): boolean;
}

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

function speechLevel(samples: Float32Array) {
    let power = 0;
    for (const sample of samples) power += sample * sample;
    const decibels = 10 * Math.log10(power / samples.length);
    return decibels > -50 ? Math.min(1, (decibels + 50) / 40) : 0;
}

function monitorLevel(stream: MediaStream, update: (level: number) => void) {
    let context: AudioContext | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    function close() {
        if (!context) return;
        clearInterval(timer);
        source?.disconnect();
        analyser?.disconnect();
        void context.close().catch(() => undefined);
        context = undefined;
    }
    try {
        context = new AudioContext();
        source = context.createMediaStreamSource(stream);
        analyser = context.createAnalyser();
        source.connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        if (context.state === "suspended") void context.resume().catch(close);
        timer = setInterval(() => {
            if (!context || !analyser) return;
            try {
                analyser.getFloatTimeDomainData(samples);
                update(speechLevel(samples));
            } catch {
                close();
            }
        }, 40);
    } catch {
        close();
    }
    return close;
}

async function captureSpeech({ binding, Capture, valid }: Native, input: VoiceInput) {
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
    let stopMeter: (() => void) | undefined;
    const listeners = new AbortController();
    function fail(reason?: unknown) {
        if (retired) return;
        retired = true;
        stopMeter?.();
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
        stopMeter?.();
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
        if (input.level) {
            stopMeter = monitorLevel(stream, (level) => {
                if (current()) input.level?.(level);
            });
        }
        input.recording(stop);
    }
    try {
        signal.addEventListener("abort", abort, { once: true });
        void start().catch(fail);
        const transcript = await result;
        if (!current() || typeof transcript !== "string") throw new Error("听写已中断");
        return transcript;
    } finally {
        retired = true;
        signal.removeEventListener("abort", abort);
        listeners.abort();
        capture.dispose();
    }
}
