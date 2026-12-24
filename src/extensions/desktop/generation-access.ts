import { assistanceError } from "../../i18n/assistance.js";
import { whileActive } from "../../runtime/requests.js";
import { sha256Hex } from "../encoding.js";
import { accountKey, type HostId, localHostId } from "./identity.js";
import { type DesktopModules, loadedExports } from "./native-modules.js";
import { generationEntry, generationServices, type TitleServices } from "./title-generation.js";
import { signedIn } from "./verified-login.js";

interface Manager {
    getHostId(): Promise<string>;
    sendRequest(
        method: "model/list" | "thread/read",
        params: object,
        options: { timeoutMs: number },
    ): Promise<unknown>;
    getRecentTurnMessageContext(id: string, options: { userRequestOnly: true }): Promise<unknown>;
    setThreadTitleWithResult(
        id: string,
        title: string,
        options: {
            expectedServerTitles: string[];
            source: "manual";
            requireAcknowledgement: true;
        },
    ): Promise<unknown>;
}

interface Binding {
    abortController: AbortController;
    scope: { get(atom: unknown, key?: string): unknown };
    getManagerForHost(scope: Binding["scope"], id: string): Manager;
}

interface GenerationTask {
    wait(): Promise<unknown>;
    [Symbol.dispose]?(): void;
}

export interface GenerationServices extends TitleServices {
    textGeneration?: {
        generate(request: {
            hostId: "local";
            cwd: null;
            model: string | null;
            threadSource: "dictation_cleanup";
            instructions: string;
            input: string;
        }): GenerationTask;
    };
}

export interface GenerationAccess {
    clientId: string | undefined;
    manager: Manager;
    services: GenerationServices;
    signal: AbortSignal;
    check(): void;
    host: HostId;
}

function route(binding: Binding, hosts: Record<string, unknown>, host: HostId) {
    const { M, V } = hosts;
    if (!M || !V) return;
    const read = (atom: unknown) =>
        binding.scope.get(atom, host) as
            | { status?: string; hostId?: string; client?: { hostId?: string } }
            | undefined;
    const connection = read(M),
        view = read(V);
    if (
        connection?.status === "ready" &&
        connection.client?.hostId === host &&
        view?.hostId === host &&
        view.status === "ready" &&
        view.client === connection.client
    )
        return connection.client;
    return;
}

function owner(binding: Binding, auth: Record<string, unknown>) {
    const {
        P,
        chatGptAuthenticatedUserId$: user,
        chatGptAuthenticatedAccountId$: workspace,
    } = auth;
    if (!P || !user || !workspace) return;
    const userId = binding.scope.get(user),
        accountId = binding.scope.get(workspace);
    if (
        typeof userId === "string" &&
        userId &&
        typeof accountId === "string" &&
        accountId &&
        signedIn(binding.scope.get(P), userId, accountId)
    )
        return accountKey({ userId, accountId });
    return;
}

export async function generationAccess(scope: string, signal: AbortSignal, host = localHostId) {
    signal.throwIfAborted();
    const entry = generationEntry();
    if (!entry) throw assistanceError("generationDisabled");
    const modules: DesktopModules = (await import(entry.src)).__webpack_require__;
    return verifyGeneration(modules, scope, signal, host, entry.current);
}

export async function verifyGeneration(
    modules: DesktopModules,
    scope: string,
    source: AbortSignal,
    host: HostId,
    current: () => boolean,
): Promise<GenerationAccess> {
    const auth = loadedExports(modules, "SPnB"),
        hosts = loadedExports(modules, "l00C");
    const environment = loadedExports(modules, "iDH4") as { l?: () => Binding | null } | undefined;
    const binding = environment?.l?.(),
        services = generationServices(modules);
    if (!binding || !auth || !hosts || !services || !current())
        throw assistanceError("generationPending");
    const signal = AbortSignal.any([source, binding.abortController.signal]);
    const client = route(binding, hosts, host),
        key = owner(binding, auth);
    if (!client || !key || (await sha256Hex(key)) !== scope) throw assistanceError("unavailable");
    const manager = binding.getManagerForHost(binding.scope, host);
    const check = () => {
        signal.throwIfAborted();
        if (
            !current() ||
            generationServices(modules) !== services ||
            loadedExports(modules, "iDH4") !== environment ||
            loadedExports(modules, "SPnB") !== auth ||
            loadedExports(modules, "l00C") !== hosts ||
            environment?.l?.() !== binding ||
            owner(binding, auth) !== key ||
            route(binding, hosts, host) !== client ||
            binding.getManagerForHost(binding.scope, host) !== manager
        )
            throw assistanceError("connectionChanged");
    };
    check();
    if ((await whileActive(signal, () => manager.getHostId())) !== host)
        throw assistanceError("hostMismatch");
    check();
    const clientId =
        typeof window === "undefined" ? undefined : window.__codexEnhancerClients?.get(client);
    return { services, manager, signal, host, check, clientId };
}
