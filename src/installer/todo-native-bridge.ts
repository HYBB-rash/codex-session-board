import {
    type ComposerDocument,
    type ComposerSessionStatus,
    composerContractVersion,
    type GranularApproval,
    isGranularApproval,
    type ComposerAttachment as TodoAttachmentInput,
    type ComposerDraft as TodoInput,
    type ComposerSettings as TodoSettings,
    composerAttachmentLimit as todoAttachmentLimit,
} from "../composer/contract.js";
import type { TodoComposerBinding } from "../extensions/todo/types.js";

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
    expectedDraft?: string;
    mount?: { editor: HTMLElement; draftId: string; unlock(): void };
    restoring: boolean;
    unlockRestore?: () => void;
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

function createTodoNativeBridge(
    limit: typeof todoAttachmentLimit,
    version: number,
    rendererSha256: string | null,
    isolatedDrafts: boolean,
    granular: typeof isGranularApproval,
    available: () => boolean,
) {
    const bridgeKey = "__codexEnhancerTodoNative";
    if (Object.hasOwn(window, bridgeKey)) return;
    let active: Session | undefined;
    const permissionListeners = new Set<() => void>();
    const fileUri = "codex-enhancer-todo:";
    const unreadable = "附件不可读取，请重新附加";
    const defaultMime = "application/octet-stream";

    function expectDraft(id: string, draftId: string) {
        const session = matching(id);
        if (session && !session.mount && draftId.startsWith("client-new-thread:"))
            session.expectedDraft = draftId;
    }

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
        if (!session || (id !== undefined && session.binding.id !== id)) return false;
        cancelSave(session);
        session.mount?.unlock();
        session.unlockRestore?.();
        clearDecorations(session);
        active = undefined;
        const native = session.native;
        if (
            id &&
            session.restoring &&
            !session.failure &&
            native &&
            rooted(native) &&
            compatible(session, native)
        ) {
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
        if (!available()) throw new Error("原生 TODO 绑定已变更，请重新打开窗口");
        if (active) throw new Error("原生输入栏的提交权已被接管");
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
            (isolatedDrafts
                ? Boolean(session.expectedDraft) && native.draftId === session.expectedDraft
                : native.draftId?.startsWith("client-new-thread:") === true)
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
        session: Session,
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
        if (input.settings.worktree) await confirmWorktree(session, input.settings.worktree);
        const expected = input.settings.permission.approvalPolicy;
        if (granular(expected)) await confirmApproval(session, expected);
    }

    async function confirmApproval(session: Session, expected: GranularApproval) {
        const deadline = Date.now() + 1000;
        while (current(session)) {
            const permission = session.native?.read().settings.permission;
            const actual = permission?.approvalPolicy;
            if (
                permission?.mode === "granular" &&
                permission.useOverride &&
                !permission.profileId &&
                granular(actual) &&
                Object.entries(expected.granular).every(
                    ([key, value]) => Reflect.get(actual.granular, key) === value,
                )
            )
                return;
            if (Date.now() >= deadline) throw new Error("原生输入栏未能恢复审批设置");
            await new Promise<void>((resolve) => window.setTimeout(resolve, 25));
        }
    }

    async function confirmWorktree(
        session: Session,
        expected: NonNullable<TodoSettings["worktree"]>,
    ) {
        const mount = session.mount;
        const deadline = Date.now() + 1000;
        while (true) {
            const native = current(session, mount);
            if (!native) throw new Error("原生输入栏已卸载，请重新打开");
            const actual = native.read().settings.worktree?.startingState;
            const expectedState = expected.startingState;
            if (
                actual?.type === expectedState.type &&
                (actual.type === "working-tree" ||
                    (expectedState.type === "branch" &&
                        actual.branchName === expectedState.branchName &&
                        actual.remoteRef === expectedState.remoteRef))
            )
                return;
            if (Date.now() >= deadline) throw new Error("原生输入栏未能恢复工作树设置");
            await new Promise<void>((resolve) => window.setTimeout(resolve, 25));
        }
    }

    function current(session: Session, mount = session.mount) {
        const native = session.native;
        return active === session &&
            mount &&
            !session.failure &&
            session.mount === mount &&
            native &&
            native.editor === mount.editor &&
            native.draftId === mount.draftId &&
            native.editor.isConnected &&
            compatible(session, native)
            ? native
            : undefined;
    }

    function lock(native: NativeComposer) {
        const root = rooted(native);
        if (!(root instanceof HTMLElement)) return () => {};
        const inert = root.inert;
        root.inert = true;
        let locked = true;
        return () => {
            if (!locked) return;
            locked = false;
            root.inert = inert;
        };
    }

    function invalidate(session: Session, reason: string) {
        cancelSave(session);
        session.mount?.unlock();
        session.unlockRestore?.();
        clearDecorations(session);
        session.ready = false;
        session.failure = reason;
        error(session, reason);
        delete session.native;
        notifyPermission();
    }

    function requireEmpty(native: NativeComposer) {
        const { text, persisted, files, images } = native.read();
        if (text.trim() || persisted.trim() || files.length || images.length)
            throw new Error("原生草稿已有内容，请关闭后重新打开");
    }

    async function hydrate(
        session: Session,
        native: NativeComposer,
        mount: NonNullable<Session["mount"]>,
    ) {
        if (session.restoring || session.ready || !native.settingsReady) return;
        await restoreInitialDraft(session, native, mount);
    }

    function restoreFailure(session: Session, failure: unknown, partial: boolean) {
        const message = failure instanceof Error ? failure.message : String(failure);
        session.failure = partial ? `草稿可能只恢复了一部分。${message}` : message;
        error(session, session.failure);
        return new Error(session.failure, { cause: failure });
    }

    async function restoreInitialDraft(
        session: Session,
        native: NativeComposer,
        mount: NonNullable<Session["mount"]>,
    ) {
        try {
            requireEmpty(native);
            session.restoring = true;
            const input = session.binding.input;
            resetInput(native, input);
            if (input) await restoreSettings(session, native, input, session.explicitEffort);
            if (!current(session, mount)) return;
            session.ready = true;
            decorate(session);
        } catch (failure) {
            if (current(session, mount)) restoreFailure(session, failure, session.restoring);
        } finally {
            mount.unlock();
        }
    }

    function bind(id: string, native: NativeComposer) {
        const session = matching(id);
        if (!session || session.failure) return;
        if (
            session.mount &&
            (!compatible(session, native) ||
                session.mount.draftId !== native.draftId ||
                session.mount.editor !== native.editor)
        ) {
            const reason = "原生输入栏或草稿归属已变更，请重新打开";
            session.failure = reason;
            queueMicrotask(() => {
                if (active === session) invalidate(session, reason);
            });
            return;
        }
        const draftId = native.draftId;
        if (!compatible(session, native) || !draftId) return;
        session.native = native;
        queueMicrotask(() => {
            if (
                active !== session ||
                session.native !== native ||
                !native.editor.isConnected ||
                session.failure
            )
                return;
            session.mount ??= {
                editor: native.editor,
                draftId,
                unlock: lock(native),
            };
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
            void hydrate(session, native, session.mount);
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

    function permissionSnapshot(permission: TodoSettings["permission"]) {
        const { approvalPolicy } = permission;
        if (
            permission.mode === "granular" &&
            permission.useOverride &&
            !permission.profileId &&
            !granular(approvalPolicy)
        )
            throw new Error("无法核对原生细粒度审批设置");
        return {
            mode: permission.mode,
            profileId: permission.profileId ?? null,
            useOverride: permission.useOverride === true,
            approvalPolicy:
                typeof approvalPolicy === "string" || granular(approvalPolicy)
                    ? approvalPolicy
                    : null,
        };
    }

    async function inputFor(
        session: Session,
        { files, images, ...input }: Snapshot,
    ): Promise<TodoInput> {
        const attachments = await Promise.all([...images.map(imageInput), ...files.map(fileInput)]);
        const encodedSize = attachments.reduce(
            (total, attachment) => total + (attachment.dataBase64?.length ?? 0),
            0,
        );
        if (encodedSize > limit.base64) throw new Error("附件总大小超过 24 MiB");
        input.settings = {
            ...input.settings,
            worktree: input.settings.worktree && { ...input.settings.worktree },
            permission: permissionSnapshot(input.settings.permission),
        };
        if (session.explicitModel && !input.settings.model)
            throw new Error("所选模型在目标主机不可用");
        if (!session.explicitModel) input.settings.model = null;
        input.settings.explicitEffort = session.explicitEffort && Boolean(input.settings.effort);
        if (input.settings.worktree && session.environment !== undefined)
            input.settings.worktree.environmentConfigPath = session.environment;
        return {
            ...input,
            attachments,
            ...(rendererSha256 && { source: { contractVersion: version, rendererSha256 } }),
        };
    }

    function cancelSave(session: Session) {
        if (!session.saving) return;
        window.clearTimeout(session.saving.timeout);
        session.saving.unlock();
        delete session.saving;
    }

    function finish(session: Session, message?: string) {
        cancelSave(session);
        decorate(session);
        if (message) {
            error(session, message);
            return;
        }
        session.settled = true;
        disarm(session.binding.id);
    }

    function ownsEditor(session: Session, editor: HTMLElement) {
        const native = current(session);
        return native?.editor === editor ? native : undefined;
    }

    function save(id: string, editor: HTMLElement) {
        const session = matching(id);
        if (!session || session.saving || session.settled) return;
        if (!available()) return error(session, "原生 TODO 绑定已变更");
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
        const mount = session.mount;
        const saving: PendingSave = {
            id: "",
            timeout: window.setTimeout(() => finish(session, "保存服务未响应"), 60_000),
            unlock: lock(native),
        };
        session.saving = saving;
        decorate(session);
        try {
            const input = await inputFor(session, native.read());
            if (session.saving !== saving) return;
            if (!current(session, mount)) {
                invalidate(session, "原生输入栏已卸载，请重新打开");
                return;
            }
            dispatchSave(session, saving, input);
        } catch (failure) {
            if (session.saving === saving)
                finish(session, failure instanceof Error ? failure.message : String(failure));
        }
    }

    function model(isDraft: boolean, options?: ModelOptions) {
        const session = active;
        if (!session || !current(session)) return options;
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
        if (!current(session)) return;
        return thread == null || thread === session.mount?.draftId ? session : undefined;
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
        const native = session && current(session);
        if (!native || !cwd) return;
        return native.hostId === hostId && native.cwd === cwd ? session : undefined;
    }

    async function pickFiles(id: string) {
        const session = matching(id);
        if (!session?.ready || session.saving || !session.native) return;
        const mount = session.mount;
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
                const native = current(session, mount);
                if (!native || session.saving) return;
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
            if (result.requestId && session?.saving?.id === result.requestId && current(session)) {
                event.preventDefault();
                finish(session, result.error);
            }
        } catch (failure) {
            console.error("TODO result could not be read", failure);
        }
    });

    function status(id: string): ComposerSessionStatus {
        const session = matching(id);
        if (!session) return { kind: "released" };
        if (session.failure) return { kind: "failed", reason: session.failure };
        if (session.mount && !current(session))
            return { kind: "failed", reason: "原生输入栏已卸载，请重新打开" };
        if (session.saving) return { kind: "saving" };
        return { kind: session.ready ? "ready" : "opening" };
    }

    function requireReady(id: string) {
        const session = matching(id);
        const state = status(id);
        const native = session && current(session);
        if (state.kind !== "ready" || !session || !native)
            throw new Error(state.kind === "failed" ? state.reason : "原生输入栏会话当前不可用");
        return { session, native };
    }

    async function readExpected(id: string) {
        const { session, native } = requireReady(id);
        const before = native.read();
        const fingerprint = JSON.stringify(before);
        const observed = await inputFor(session, before);
        const latest = requireReady(id).native;
        const now = latest.read();
        if (
            fingerprint !== JSON.stringify(now) ||
            before.files.some((attachment, index) => attachment.file !== now.files[index]?.file)
        )
            throw new Error("原生草稿已变更，请重新读取");
        return { session, latest, observed };
    }

    async function readDraft(id: string) {
        return (await readExpected(id)).observed;
    }

    async function restoreDraft(id: string, expected: TodoInput, draft: TodoInput) {
        const { session, latest, observed } = await readExpected(id);
        if (JSON.stringify(observed) !== JSON.stringify(expected) || current(session) !== latest)
            throw new Error("原生草稿已变更，请重新读取");
        requireRestorable(draft, observed);
        await applyDraft(session, latest, draft);
    }

    function requireRestorable(draft: TodoInput, observed: TodoInput) {
        if (draft.hostId !== observed.hostId || draft.cwd !== observed.cwd)
            throw new Error("原生草稿的执行目标不可更改");
        if (
            draft.settings.serviceTier !== observed.settings.serviceTier ||
            Boolean(draft.settings.worktree) !== Boolean(observed.settings.worktree) ||
            (!draft.settings.model && Boolean(observed.settings.model))
        )
            throw new Error("原生输入栏无法原地恢复指定设置");
    }

    async function applyDraft(session: Session, native: NativeComposer, draft: TodoInput) {
        const unlock = lock(native);
        session.unlockRestore = unlock;
        session.ready = false;
        try {
            session.explicitModel = Boolean(draft.settings.model);
            session.explicitEffort = draft.settings.explicitEffort ?? session.explicitModel;
            session.environment = draft.settings.worktree?.environmentConfigPath ?? null;
            resetInput(native, draft);
            await restoreSettings(session, native, draft, session.explicitEffort);
            if (!current(session)) throw new Error("原生输入栏已卸载，请重新打开");
            session.ready = true;
        } catch (failure) {
            if (!current(session)) throw failure;
            throw restoreFailure(session, failure, true);
        } finally {
            unlock();
            delete session.unlockRestore;
        }
    }

    Object.defineProperty(window, bridgeKey, {
        value: Object.freeze({
            get version() {
                return available() ? version : null;
            },
            isolatedDrafts,
            expectDraft,
            arm,
            disarm,
            ready: (id: string) => status(id).kind === "ready",
            status,
            readDraft,
            restoreDraft,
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

export function todoNativeBootSource(
    rendererSha256: string | null = null,
    isolatedDrafts = false,
    checkBindings = false,
) {
    const available = checkBindings ? "()=>validBindings" : "()=>true";
    return `;(${createTodoNativeBridge.toString()})(${JSON.stringify(todoAttachmentLimit)},${composerContractVersion},${JSON.stringify(rendererSha256)},${isolatedDrafts},${isGranularApproval.toString()},${available});\n`;
}
