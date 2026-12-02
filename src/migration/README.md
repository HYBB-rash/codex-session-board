# Legacy board import

English | [中文](README.zh.md)

## Snapshot and publish

The [CLI](../bin/codex-session-board.ts) snapshots the main and available host SQLite databases separately, including committed WAL data. Hot rollback journal recovery locks the source and uses a private copy. After all backups succeed, it publishes configuration, databases, supported sidecars and receipt together to an unused destination. [Snapshot coordinator](legacy.ts) · [SQLite backup](database.ts)

[Path resolution](files.ts) walks to the nearest existing parent when a path is missing. Permission failures propagate.

## Bind and project

[Identity encoding](../extensions/desktop/identity.ts) works without a desktop connection. Preserving keys keeps old cards and history addressable. [Project identity](../extensions/project-identity.ts) interprets current project keys and their owners. [Draft projection](drafts.ts) resolves historical aliases.

The [runtime](runtime.ts) reads the import only for the explicitly bound account and user. [Projection](projection.ts) requires one-to-one source and destination host mappings. Unbound databases stay in the snapshot. Historical session keys can contain non-UUID text. A remote record becomes a displayable cached card only after its host and thread ID pass native identity checks. The [ledger projection](ledger.ts) imports archive receipts, sorts and pending drafts. Saved records and explicit configuration take precedence over imported values.

Card projection reads input revisions and selected states from their SQLite columns. Title jobs require matching card versions. The ledger groups archive rows by batch before sorting positions. The snapshot retains the old project table and source configuration. Draft settings supply project aliases.

## Roll back and verify

Rollback checks the migration ID, file digests and directory contents, then moves the import into a retained backup directory. Imported history drops out of runtime reads. Changes written to the local board since import remain. The [migration regressions](legacy.test.ts) exercise concurrent publication, a corrupt remote database, committed and uncommitted WAL data, non-UUID keys and rollback after new manual edits.

For commands and binding configuration, use the [installation guide](../../README.md). `task-migration` transfers eligible records to a host journal and reports individual successes and pending items. `archive-migration` moves active conversations from the old archive section into review. Both run against the current desktop through the [board service](../extensions/service.ts). Their preview and recovery rules are in the [host migration guide](../../docs/session-board-host-tasks.md) and the [installation guide](../../README.md).
