# Native Composer contract

English | [中文](composer.zh.md)

## Session ownership

[Composer contract v1](../../src/composer/contract.ts) covers the primary new-conversation editor in a Desktop window. The host prepares a fresh route and a one-time session ID. A feature claims submission before asking the host to open the editor. `open()` waits for the native editor and settings. `registration` means SSH needs registration before an editor can open. Other open failures carry a reason. A second claim on that editor fails with an ownership conflict.

Features use their `ComposerSession` handle to read status and drafts, restore over an expected snapshot, and release their claim. Read access can be shared by passing `status` or `readDraft` to another observer. The native binding checks account, user, host, project, working directory, logical draft and mounted editor. A render of the same editor may update access functions. Replacing the editor or changing its owner invalidates its session. Reopening a saved TODO gets a new session ID, while the card keeps its durable ID. The verified Linux adapters allocate a native draft slot from that session ID before navigation. This isolates simultaneous windows from the native shared home draft.

## Draft and submission

`ComposerDraft` carries plain and persisted text, the JSON editor document, image/file attachments, and model, reasoning effort, collaboration mode, permission selection and worktree settings used by TODO. The native schema interprets the document. Captured drafts include the contract version and renderer SHA-256. Previously saved drafts without source metadata still open. For in-place restore, supply an untouched snapshot as `expected` and keep the execution target and current worktree kind. Explicit model selections can be applied when the target supports them. Service tier is selected by the card run workflow. Caret position, selection, history, transient menus, and native upload progress are outside the round-trip guarantee. Composer attachments use the shared 24 MiB limit. A path-only file stays a path reference on the bound host. Unreadable attachments produce an error.

Initial restoration requires an empty native draft. In-place restoration checks the expected snapshot again after reading attachments. It updates the native document, attachments and supported settings. If a native setter fails after a prior change, the session reports a possible partial restore. Release invalidates results; a native setter or already dispatched save may still finish.

The renderer adapter maps native entry points to the claimed editor. Return and the primary button share the submission dispatcher. Automatic submissions and covered direct annotation paths are suppressed during a claim. The feature receives a semantic draft and a request ID. Rejecting `submit` retains input and displays the error. `saved` runs only after the bound editor acknowledges success. Releasing the claim stops accepting results for that session. A manual retry of the same payload reuses its request ID for persistence deduplication. The composer leaves ordinary sessions to the host's native submission handler.

## Feature integration

[TODO integration](../../src/runtime/board/todo-composer.ts) supplies persistence and handles confirmed saves. [Review extension](../../src/runtime/board/composer-example.ts) demonstrates validating a semantic draft before saving. An integration receives `ComposerAccess` and a host-provided session ID and route starter. Keep the returned handle until the overlay closes. Surface the reason from `open()` or `status()` to the person editing. An ownership conflict calls for releasing the current claim or opening another window. A changed draft requires a read before any further restore.

```typescript
const session = claimReviewDraft(composer, sessionId, start, save);
try {
    if ((await session.open()) === "ready") show(await session.readDraft());
} catch (error) {
    session.release();
    throw error;
}
```

The runtime wires the overlay's close callback to `session.release()`. `npm run lint` validates the imports and host access in both feature modules with [the Composer boundary check](../../scripts/check-composer-boundary.mjs). Renderer bindings, factory identifiers and DOM anchors are private to the [installer adapter](../../src/installer/todo-native-composer.ts).
