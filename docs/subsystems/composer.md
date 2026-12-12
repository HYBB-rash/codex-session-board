# Native Composer contract

English | [中文](composer.zh.md)

## Editor, feature session, and card

The persistent card ID survives reopening. Each open gets a fresh feature session so two windows opening the same TODO have distinct native draft slots and receipts from the old editor cannot resolve the new session. While the feature holds submission rights, the main button, Enter, and covered direct-send actions must respect the same ownership boundary. Otherwise saving a TODO can send a Codex message. [Contract](../../src/composer/contract.ts) · [Native acceptance](../../acceptance/README.md#原生-composer)

## Draft round-trip boundary

The native schema interprets the document JSON. Text, references, attachments, and execution settings round trip as draft data. The cursor, selection, undo history, and native upload state belong to the editor instance. Attachment paths belong to the original host. Restore rechecks the original draft after asynchronous reads to avoid overwriting text entered during the wait. Releasing submission rights invalidates late results. Native settings or writes already started can still complete. [Native binding](../../src/installer/todo-native-composer.ts) · [TODO integration](../../src/runtime/board/todo-composer.ts)

The board accepts a draft before writing it to the target host asynchronously. The editor can close and the card can appear before the write is confirmed. Acceptance checks read the specific revision of the same record. The [run claim](../../src/extensions/todo/run-claim.ts) captures the speed picked on the card. Editing again preserves the committed speed.

Native granular approval combines independent flags. Storing just the mode loses the information needed to reconstruct the scope of approval. The [native bridge](../../src/installer/todo-native-bridge.ts) checks the flags during restoration. The [first turn](../../src/extensions/todo/execution.ts) uses the same policy. A failed check preserves the previous revision.
