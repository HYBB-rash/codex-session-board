import type {
    ComposerDocument,
    TodoAttachmentInput,
    TodoComposerBinding,
    TodoInput,
    TodoSettings,
} from "../extensions/todo/types.js";

type Binding = TodoComposerBinding & { accountId: string; userId: string };
type ModelOptions = { persistAsDefault?: boolean };
type NativePermission = { mode?: string; profileId?: string | null };

interface NativeFile {
    id?: string;
    name?: string;
    label?: string;
    path?: string;
    fsPath?: string;
    file?: File;
    mediaType?: string;
    dataBase64?: string;
}

interface NativeImage {
    id?: string;
    src: string;
    filename?: string;
}

interface Snapshot extends Omit<TodoInput, "attachments"> {
    images: NativeImage[];
    files: NativeFile[];
}

interface NativeComposer {
    accountId: string | null;
    userId: string | null;
    hostId: string;
    projectId: string | null;
    cwd: string | null;
    draftId: string | null;
    editor: HTMLElement;
    sendLabel: string;
    settingsReady: boolean;
    read(): Snapshot;
    resetDocument(document?: ComposerDocument): void;
    restoreImages(images: object[]): void;
    restoreFiles(files: NativeFile[]): void;
    appendFiles(files: NativeFile[]): void;
    restoreMode(mode: TodoSettings["mode"]): void;
    restoreWorktree(options: TodoSettings["worktree"]): void;
    restoreModel(model: string, effort: string | null): Promise<boolean | undefined>;
    restorePermission(permission: TodoSettings["permission"]): void;
}

interface PendingSave {
    id: string;
    timeout: number;
    unlock(): void;
}

interface Session {
    binding: Binding;
    native?: NativeComposer;
    draftId?: string;
    restoring: boolean;
    ready: boolean;
    explicitModel: boolean;
    settled: boolean;
    mode: TodoSettings["mode"];
    permission?: NativePermission;
    environment?: string | null;
    failure?: string;
    saving?: PendingSave;
    previousSave?: { id: string; payload: string };
    badge?: HTMLElement;
    observer?: MutationObserver;
}

function createTodoNativeBridge() {
    const bridgeKey = "__codexEnhancerTodoNative";
    if (Object.hasOwn(window, bridgeKey)) return;
    let active: Session | undefined;
    const permissionListeners = new Set<() => void>();
    const fileUri = "codex-enhancer-todo:";

    function matching(id?: string) {
        return active?.binding.id === id ? active : undefined;
    }

    function rooted(native?: NativeComposer) {
        return native?.editor.isConnected
            ? (native.editor.closest("[data-codex-composer-root]") ?? native.editor.parentElement)
            : null;
    }

    function decorate(session: Session) {
        const native = session.native;
        const root = rooted(native);
        if (!root || !native) return;
        const label = session.saving ? "正在保存 TODO" : "保存 TODO";
        const selector = `button[aria-label="${CSS.escape(native.sendLabel)}"], button[data-codex-enhancer-todo-submit]`;
        for (const button of root.querySelectorAll(selector)) {
            if (button.getAttribute("aria-label") !== label)
                button.setAttribute("aria-label", label);
            button.setAttribute("data-codex-enhancer-todo-submit", "");
            if (session.saving) button.setAttribute("aria-busy", "true");
            else button.removeAttribute("aria-busy");
        }
    }

    function clearDecorations(session: Session) {
        session.observer?.disconnect();
        session.badge?.remove();
        const native = session.native;
        if (!native) return;
        for (const button of rooted(native)?.querySelectorAll(
            "[data-codex-enhancer-todo-submit]",
        ) ?? []) {
            button.setAttribute("aria-label", native.sendLabel);
            button.removeAttribute("aria-busy");
            button.removeAttribute("data-codex-enhancer-todo-submit");
        }
    }

    function error(session: Session, message: string) {
        if (active !== session) return;
        const root = rooted(session.native);
        if (!root) return;
        const badge = session.badge ?? document.createElement("div");
        badge.setAttribute("role", "alert");
        badge.style.cssText = "font-size:12px;padding:6px 12px;color:var(--color-text-danger)";
        badge.textContent = `无法保存 TODO，输入已保留。${message}`;
        if (!badge.isConnected) root.append(badge);
        session.badge = badge;
    }

    function disarm(id?: string) {
        const session = active;
        if (!session || (id !== undefined && session.binding.id !== id) || session.saving)
            return false;
        clearDecorations(session);
        active = undefined;
        const native = session.native;
        if (id && session.restoring && native && rooted(native) && compatible(session, native)) {
            try {
                resetInput(native);
            } catch (failure) {
                console.error("TODO input could not be cleared", failure);
            }
        }
        notifyPermission();
        return true;
    }

    function arm(binding: Binding) {
        if (active?.saving) throw new Error("TODO 正在保存");
        disarm();
        active = {
            binding,
            settled: false,
            explicitModel: Boolean(binding.input?.settings.model),
            restoring: false,
            ready: false,
            mode: binding.input?.settings.mode ?? "default",
            ...(binding.input?.settings.worktree
                ? { environment: binding.input.settings.worktree.environmentConfigPath }
                : {}),
        };
    }

    function compatible(session: Session, native: NativeComposer) {
        const binding = session.binding;
        return (
            native.accountId === binding.accountId &&
            native.userId === binding.userId &&
            native.hostId === binding.hostId &&
            native.projectId === binding.projectId &&
            (binding.cwd == null || native.cwd === binding.cwd) &&
            native.draftId?.startsWith("client-new-thread:") === true
        );
    }

    function restoreAttachments(native: NativeComposer, attachments: TodoAttachmentInput[]) {
        const images = attachments
            .filter(({ kind }) => kind === "image")
            .map((attachment) => ({
                id: attachment.id ?? crypto.randomUUID(),
                filename: attachment.name,
                src: `data:${attachment.mime ?? "image/png"};base64,${attachment.dataBase64}`,
                uploadStatus: "idle",
            }));
        const files = attachments
            .filter(({ kind }) => kind === "file")
            .map((attachment) => {
                const id = attachment.id ?? crypto.randomUUID();
                const path = attachment.path ?? `${fileUri}${id}`;
                return {
                    id,
                    label: attachment.name,
                    path,
                    fsPath: path,
                    ...(attachment.dataBase64 !== undefined
                        ? { dataBase64: attachment.dataBase64 }
                        : {}),
                    ...(attachment.mime ? { mediaType: attachment.mime } : {}),
                };
            });
        native.restoreImages(images);
        native.restoreFiles(files);
    }

    function resetInput(native: NativeComposer, input?: TodoInput) {
        native.resetDocument(input?.document);
        restoreAttachments(native, input?.attachments ?? []);
    }

    async function hydrate(session: Session, native: NativeComposer) {
        if (session.restoring || session.ready || !native.settingsReady) return;
        session.restoring = true;
        try {
            const input = session.binding.input;
            resetInput(native, input);
            if (input) {
                native.restoreMode(input.settings.mode);
                native.restoreWorktree(input.settings.worktree);
                native.restorePermission(input.settings.permission);
                const { model, effort } = input.settings;
                if (model && (await native.restoreModel(model, effort)) === false)
                    throw new Error("所选模型在目标主机不可用");
            }
            session.ready = true;
            decorate(session);
        } catch (failure) {
            session.failure = failure instanceof Error ? failure.message : String(failure);
            error(session, session.failure);
        }
    }

    function bind(id: string, native: NativeComposer) {
        const session = matching(id);
        if (!session || !native.draftId) return;
        if (session.restoring && session.draftId !== native.draftId) {
            delete session.native;
            return;
        }
        session.native = native;
        if (!compatible(session, native)) return;
        session.draftId = native.draftId;
        queueMicrotask(() => {
            if (active !== session || session.native !== native || !native.editor.isConnected)
                return;
            if (!session.observer) {
                session.observer = new MutationObserver(() => decorate(session));
                const root = rooted(native);
                if (root)
                    session.observer.observe(root, {
                        subtree: true,
                        childList: true,
                        attributes: true,
                        attributeFilter: ["aria-label"],
                    });
                notifyPermission();
            }
            if (!session.failure) void hydrate(session, native);
        });
    }

    function model(isDraft: boolean, options?: ModelOptions) {
        const session = active;
        if (!session || !rooted(session.native)) return options;
        if (!isDraft) return null;
        if (options?.persistAsDefault !== false) session.explicitModel = true;
        return { ...options, persistAsDefault: false };
    }

    function permissionSession(thread: string | null, hostId: string) {
        const session = active;
        if (!session || session.binding.hostId !== hostId || !rooted(session.native)) return;
        return thread == null || thread === session.draftId ? session : undefined;
    }

    function notifyPermission() {
        for (const listener of permissionListeners) listener();
    }

    function subscribePermission(listener: () => void) {
        permissionListeners.add(listener);
        return () => permissionListeners.delete(listener);
    }

    function permission(thread: string | null, hostId: string) {
        return permissionSession(thread, hostId)?.permission;
    }

    function setPermission(thread: string | null, hostId: string, selection: NativePermission) {
        const session = permissionSession(thread, hostId);
        if (!session) return false;
        session.permission = { ...session.permission, ...selection };
        notifyPermission();
        return true;
    }

    function modeSession(thread: string | null) {
        const session = active;
        if (!session || !rooted(session.native)) return;
        return thread == null || thread === session.draftId ? session : undefined;
    }

    function mode(thread: string | null) {
        return modeSession(thread)?.mode;
    }

    function setMode(thread: string | null, selection: TodoSettings["mode"]) {
        const session = modeSession(thread);
        if (!session) return false;
        session.mode = selection === "plan" ? "plan" : "default";
        notifyPermission();
        return true;
    }

    function environmentSession(hostId: string, cwd: string | null) {
        const session = active;
        const native = session?.native;
        if (!native || !cwd || !rooted(native)) return;
        return native.hostId === hostId && native.cwd === cwd ? session : undefined;
    }

    function environment(hostId: string, cwd: string | null) {
        return environmentSession(hostId, cwd)?.environment;
    }

    function setEnvironment(hostId: string, cwd: string | null, config: string | null) {
        const session = environmentSession(hostId, cwd);
        if (!session) return false;
        session.environment = config;
        notifyPermission();
        return true;
    }

    Object.defineProperty(window, bridgeKey, {
        value: Object.freeze({
            version: 1,
            arm,
            disarm,
            ready: (id: string) => matching(id)?.ready === true,
            failure: (id: string) => matching(id)?.failure ?? null,
            bind,
            model,
            permission,
            setPermission,
            subscribePermission,
            mode,
            setMode,
            environment,
            setEnvironment,
        }),
    });
}

export function todoNativeBootSource() {
    return `;(${createTodoNativeBridge.toString()})();\n`;
}
