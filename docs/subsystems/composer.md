# Native Composer contract

English | [中文](composer.zh.md)

## Editor, feature session, and card

The persistent card ID survives reopening. Each open gets a fresh feature session so two windows opening the same TODO have distinct native draft slots and receipts from the old editor cannot resolve the new session. While the feature holds submission rights, the main button, Enter, and covered direct-send actions must respect the same ownership boundary. Otherwise saving a TODO can send a Codex message. [Contract](../../src/composer/contract.ts) · [Native acceptance](../../acceptance/composer-native-20261208.zh.md)

## Draft round-trip boundary

The native schema interprets the document JSON. Text, references, attachments, and execution settings round trip as draft data. The cursor, selection, undo history, and native upload state belong to the editor instance. Attachment paths belong to the original host. Restore rechecks the original draft after asynchronous reads to avoid overwriting text entered during the wait. Releasing submission rights invalidates late results. Native settings or writes already started can still complete. [Native binding](../../src/installer/todo-native-composer.ts) · [TODO integration](../../src/runtime/board/todo-composer.ts)
