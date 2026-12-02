import {
    type ComposerDocument,
    type TodoAttachmentInput,
    type TodoComposerBinding,
    type TodoInput,
    type TodoSettings,
    todoAttachmentLimit,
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
    explicitEffort: boolean;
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

function createTodoNativeBridge(limit: typeof todoAttachmentLimit) {
    const bridgeKey = "__codexEnhancerTodoNative";
    if (Object.hasOwn(window, bridgeKey)) return;
    let active: Session | undefined;
    const permissionListeners = new Set<() => void>();
    const fileUri = "codex-enhancer-todo:";
    const unreadable = "附件不可读取，请重新附加";
    const defaultMime = "application/octet-stream";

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
            explicitEffort:
                binding.input?.settings.explicitEffort ?? Boolean(binding.input?.settings.model),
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

    async function restoreSettings(
        native: NativeComposer,
        input: TodoInput,
        explicitEffort: boolean,
    ) {
        native.restoreMode(input.settings.mode);
        native.restoreWorktree(input.settings.worktree);
        native.restorePermission(input.settings.permission);
        const { model, effort } = input.settings;
        const restoreModel = model ?? (explicitEffort ? native.read().settings.model : null);
        if (restoreModel && (await native.restoreModel(restoreModel, effort)) === false)
            throw new Error("所选模型在目标主机不可用");
    }

    async function hydrate(session: Session, native: NativeComposer) {
        if (session.restoring || session.ready || !native.settingsReady) return;
        session.restoring = true;
        try {
            const input = session.binding.input;
            resetInput(native, input);
            if (input) await restoreSettings(native, input, session.explicitEffort);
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

    async function blobData(blob: Blob, image = false) {
        if (blob.size > limit.bytes) throw new Error("附件超过 24 MiB");
        const url = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error(unreadable));
            reader.onload = () => resolve(String(reader.result));
            reader.readAsDataURL(blob);
        });
        return dataParts(url, image);
    }

    function dataParts(url: string, image: boolean) {
        if (image && !url.startsWith("data:image/")) throw new Error(unreadable);
        const result = /^data:([^;,]*);base64,([a-zA-Z0-9+/]*={0,2})$/.exec(url);
        if (result?.[2] === undefined) throw new Error(unreadable);
        if (result[2].length > limit.base64) throw new Error("附件超过 24 MiB");
        return { mime: result[1] || defaultMime, dataBase64: result[2] };
    }

    function attachmentIdentity(kind: TodoAttachmentInput["kind"], name: string, id?: string) {
        return { kind, name, ...(id ? { id } : {}) };
    }

    async function imageInput(image: NativeImage): Promise<TodoAttachmentInput> {
        const data = image.src.startsWith("blob:")
            ? await blobData(await (await fetch(image.src)).blob(), true)
            : dataParts(image.src, true);
        return { ...attachmentIdentity("image", image.filename ?? "image.png", image.id), ...data };
    }

    async function fileContents({ file, dataBase64, mediaType }: NativeFile, path?: string) {
        if (file) return blobData(file);
        if (dataBase64 !== undefined) return { dataBase64, mime: mediaType ?? defaultMime };
        if (!path) throw new Error(unreadable);
        return {};
    }

    async function fileInput(entry: NativeFile): Promise<TodoAttachmentInput> {
        const nativePath = entry.fsPath ?? entry.path;
        const path = nativePath?.startsWith(fileUri) ? undefined : nativePath;
        const name = entry.name || entry.label || entry.file?.name || path?.split(/[/\\]/).at(-1);
        if (!name) throw new Error(unreadable);
        return {
            ...attachmentIdentity("file", name, entry.id),
            ...(await fileContents(entry, path)),
            ...(path ? { path } : {}),
        };
    }

    async function inputFor(session: Session, native: NativeComposer): Promise<TodoInput> {
        const { files, images, ...input } = native.read();
        const attachments = await Promise.all([...images.map(imageInput), ...files.map(fileInput)]);
        if (!input.text.trim() && attachments.length === 0) throw new Error("请输入待办内容");
        const encodedSize = attachments.reduce(
            (total, attachment) => total + (attachment.dataBase64?.length ?? 0),
            0,
        );
        if (encodedSize > limit.base64) throw new Error("附件总大小超过 24 MiB");
        if (session.explicitModel && !input.settings.model)
            throw new Error("所选模型在目标主机不可用");
        if (!session.explicitModel) input.settings.model = null;
        input.settings.explicitEffort = session.explicitEffort && Boolean(input.settings.effort);
        if (input.settings.worktree && session.environment !== undefined)
            input.settings.worktree.environmentConfigPath = session.environment;
        return { ...input, attachments };
    }

    function finish(session: Session, message?: string) {
        window.clearTimeout(session.saving?.timeout);
        session.saving?.unlock();
        delete session.saving;
        decorate(session);
        if (message) {
            error(session, message);
            return;
        }
        session.settled = true;
        disarm(session.binding.id);
    }

    function ownsEditor(session: Session, editor: HTMLElement) {
        const native = session.native;
        return native && native.editor === editor && compatible(session, native) ? native : null;
    }

    function save(id: string, editor: HTMLElement) {
        const session = matching(id);
        if (!session || session.saving || session.settled) return;
        const native = ownsEditor(session, editor);
        if (!native) {
            error(session, "目标主机或项目已变更");
            return;
        }
        if (!session.ready) {
            error(session, session.failure ?? "原生输入栏仍在连接");
            return;
        }
        return requestSave(session, native);
    }

    function dispatchSave(session: Session, saving: PendingSave, input: TodoInput) {
        const payload = JSON.stringify(input);
        const previous = session.previousSave;
        const requestId = payload === previous?.payload ? previous.id : crypto.randomUUID();
        saving.id = requestId;
        session.previousSave = { id: requestId, payload };
        window.dispatchEvent(
            new CustomEvent("codex-enhancer:todo-submit", {
                detail: JSON.stringify({ id: session.binding.id, requestId, input }),
            }),
        );
    }

    async function requestSave(session: Session, native: NativeComposer) {
        session.badge?.remove();
        const root = rooted(native);
        const rootWasInert = root instanceof HTMLElement && root.inert;
        if (root instanceof HTMLElement) root.inert = true;
        const saving: PendingSave = {
            id: "",
            timeout: window.setTimeout(() => finish(session, "保存服务未响应"), 60_000),
            unlock() {
                if (root instanceof HTMLElement) root.inert = rootWasInert;
            },
        };
        session.saving = saving;
        decorate(session);
        try {
            const input = await inputFor(session, native);
            if (active !== session || session.saving !== saving) return;
            dispatchSave(session, saving, input);
        } catch (failure) {
            if (session.saving === saving)
                finish(session, failure instanceof Error ? failure.message : String(failure));
        }
    }

    function model(isDraft: boolean, options?: ModelOptions) {
        const session = active;
        if (!session || !rooted(session.native)) return options;
        if (!isDraft) return null;
        if (options?.persistAsDefault !== false) {
            session.explicitModel = true;
            session.explicitEffort = true;
        }
        return { ...options, persistAsDefault: false };
    }

    function draftSession(thread: string | null, ...host: [] | [hostId: string]) {
        const session = active;
        if (!session || (host.length && session.binding.hostId !== host[0])) return;
        if (!rooted(session.native)) return;
        return thread == null || thread === session.draftId ? session : undefined;
    }

    function notifyPermission() {
        for (const listener of permissionListeners) listener();
    }

    function subscribePermission(listener: () => void) {
        permissionListeners.add(listener);
        return () => permissionListeners.delete(listener);
    }

    function changeSetting<Key extends "permission" | "mode" | "environment">(
        session: Session | undefined,
        key: Key,
        next: (current: Session[Key]) => Session[Key],
    ) {
        if (!session) return false;
        session[key] = next(session[key]);
        notifyPermission();
        return true;
    }

    function environmentSession(hostId: string, cwd: string | null) {
        const session = active;
        const native = session?.native;
        if (!native || !cwd || !rooted(native)) return;
        return native.hostId === hostId && native.cwd === cwd ? session : undefined;
    }

    async function pickFiles(id: string) {
        const session = matching(id);
        if (!session?.ready || session.saving || !session.native) return;
        const chooser = document.createElement("input");
        chooser.type = "file";
        chooser.multiple = true;
        chooser.onchange = async () => {
            try {
                const staged = await Promise.all(
                    [...(chooser.files ?? [])].map(async (file) => ({
                        ...(await blobData(file)),
                        file,
                        label: file.name,
                        path: `${fileUri}${crypto.randomUUID()}`,
                    })),
                );
                const native = session.native;
                if (session !== active || !native) return;
                native.appendFiles(staged);
            } catch (failure) {
                error(session, failure instanceof Error ? failure.message : String(failure));
            }
        };
        chooser.click();
    }

    window.addEventListener("codex-enhancer:todo-result", (event) => {
        if (!(event instanceof CustomEvent) || typeof event.detail !== "string") return;
        try {
            const result = JSON.parse(event.detail) as {
                id: string;
                requestId: string;
                error?: string;
            };
            const session = matching(result.id);
            if (result.requestId && session?.saving?.id === result.requestId) {
                event.preventDefault();
                finish(session, result.error);
            }
        } catch (failure) {
            console.error("TODO result could not be read", failure);
        }
    });

    Object.defineProperty(window, bridgeKey, {
        value: Object.freeze({
            version: 1,
            arm,
            disarm,
            ready: (id: string) => matching(id)?.ready === true,
            failure: (id: string) => matching(id)?.failure ?? null,
            bind,
            save,
            model,
            permission: (thread: string | null, hostId: string) =>
                draftSession(thread, hostId)?.permission,
            setPermission: (thread: string | null, hostId: string, selection: NativePermission) =>
                changeSetting(draftSession(thread, hostId), "permission", (current) => ({
                    ...current,
                    ...selection,
                })),
            subscribePermission,
            mode: (thread: string | null) => draftSession(thread)?.mode,
            setMode: (thread: string | null, selection: TodoSettings["mode"]) =>
                changeSetting(draftSession(thread), "mode", () =>
                    selection === "plan" ? "plan" : "default",
                ),
            environment: (hostId: string, cwd: string | null) =>
                environmentSession(hostId, cwd)?.environment,
            setEnvironment: (hostId: string, cwd: string | null, config: string | null) =>
                changeSetting(environmentSession(hostId, cwd), "environment", () => config),
            pickFiles,
        }),
    });
}

export function todoNativeBootSource() {
    return `;(${createTodoNativeBridge.toString()})(${JSON.stringify(todoAttachmentLimit)});\n`;
}
