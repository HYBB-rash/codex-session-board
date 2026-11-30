# Session board boundaries

English | [中文](session-board.zh.md)

## Desktop ownership

The current Codex window owns login, host connections, projects, threads, and native sidebar sections. The [desktop adapter](../../src/extensions/desktop/connection.ts) identifies a thread by host and thread ID and distinguishes a logical section from its host replica. The [placement rules](../../src/extensions/placement.ts) project native section membership into board columns.

## Local state and public operations

The board stores its own annotations and preferences through the [runtime storage adapter](../../src/runtime/board/storage.ts). The [archive ledger](../../src/extensions/archive.ts) tracks board-initiated archive and restore operations. Thread mutations go through the desktop connection. The [compatibility operations](../../src/compat/operations.ts) share operation definitions between CLI and MCP; the [compatibility server](../../src/compat/server.ts) relays live requests to the runtime and provides cached reads when necessary.

## Session cards and placement

The [shared session card](../../src/ui/card.tsx) shows tags for project, side-chat activity, and archive status when applicable. After a drag or edit, the card stays at its last known placement until the [save flow](../../src/ui/edit/edits.ts) receives a valid receipt or a refresh reads the confirmed placement. The card's column communicates its placement.

## TODO launch validation

Before creating a thread, the [TODO launch service](../../src/extensions/todo/service.ts) verifies the execution host, project, and working directory and prepares saved attachments and explicitly selected skills. Inline file references retain their original paths and line numbers in the prompt. The running thread determines whether those files are readable and their line numbers are valid.

## TODO deletion

The [TODO service](../../src/extensions/todo/service.ts) rereads the latest record on its owning host before deleting a draft or retryable TODO. Deletion, edits, and launch claims compete for the same next journal entry. After a lost acknowledgment, the board reads the owning host to confirm the deletion before removing the card. Deletion writes a terminal marker for the TODO and leaves its native thread, worktree, and shared attachments under their existing owners. Older clients recognize the terminal phase and hide the card on readback.
