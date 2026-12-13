import {
    type ComposerDocument,
    type ComposerSessionStatus,
    composerContractVersion,
    type GranularApproval,
    isGranularApproval,
    type ComposerAttachment as TodoAttachmentInput,
    type ComposerDraft as TodoInput,
    type ComposerSettings as TodoSettings,
} from "../composer/contract.js";
import type { TodoComposerBinding } from "../extensions/todo/types.js";

type Binding = TodoComposerBinding & { accountId: string; userId: string };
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
    version: number,
    isolatedDrafts: boolean,
    granular: typeof isGranularApproval,
    available: () => boolean,
) {
    const bridgeKey = "__codexEnhancerTodoNative";
    if (Object.hasOwn(window, bridgeKey)) return;
    let active: Session | undefined;
    const fileUri = "codex-enhancer-todo:";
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
        session.mount?.unlock();
        session.unlockRestore?.();
        clearDecorations(session);
        session.ready = false;
        session.failure = reason;
        error(session, reason);
        delete session.native;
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
            }
            void hydrate(session, native, session.mount);
        });
    }

    function status(id: string): ComposerSessionStatus {
        const session = matching(id);
        if (!session) return { kind: "released" };
        if (session.failure) return { kind: "failed", reason: session.failure };
        if (session.mount && !current(session))
            return { kind: "failed", reason: "原生输入栏已卸载，请重新打开" };
        if (session.saving) return { kind: "saving" };
        return { kind: session.ready ? "ready" : "opening" };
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
            bind,
        }),
    });
}

export function todoNativeBootSource(isolatedDrafts = false, checkBindings = false) {
    const available = checkBindings ? "()=>validBindings" : "()=>true";
    return `;(${createTodoNativeBridge.toString()})(${composerContractVersion},${isolatedDrafts},${isGranularApproval.toString()},${available});\n`;
}
