# Source map

English | [中文](README.zh.md)

## Module ownership

| Directory | Responsibility |
| --- | --- |
| [bin](bin/README.md) | Reviewed CLI reuse, stop and migration dispatch. Write constraints belong to the modules that execute the commands. |
| [installer](installer/README.md) | Reviewed copy and RPM recovery, release selection and official-window handshakes. macOS signatures and Windows port ownership require host evidence. |
| [runtime](runtime/README.md) | Reviewed window relay, epochs, timeouts and persistence entry points. Actual two-window misdelivery awaits verification. Same-document reinjection has a duplicate-subscription counterexample. |
| [extensions](extensions/README.md) | Reviewed edits, phase takeover, record publication and archive recovery. Restart after a lost restore reply has regression coverage. Cross-device timing needs host evidence. |
| [compat](compat/README.md) | Reviewed HTTP, CLI and MCP authorization, operation inventory and offline snapshots. See the module's acceptance references for desktop disconnection evidence. |
| [ui](ui/README.md) | Reviewed page entry, drafts, previews and focus. Same-ID save failures across accounts and native focus during reconnect await verification. |
| [migration](migration/README.md) | Reviewed legacy snapshots, explicit bindings, later overrides and rollback. Each database is backed up separately. |

See the [architecture](../docs/architecture.md) for startup order. The first pass reviewed the listed paths in all seven directories. No directory awaits its first review. Follow each entry for local mechanisms, contract owners, evidence and open guarantees. See the [independent walkthroughs](../acceptance/maintenance-review-20261202.zh.md) for modification scenarios and navigation fixes.

For changes spanning directories, start with [column sort values and revisions](../docs/subsystems/session-board.md#column-sort), [account ledger ordering](../docs/subsystems/recovery.md#ledger-writes), [persisted input identity](../docs/subsystems/board-edits.md), or [offline identity and binding](migration/README.md). The [source review](../acceptance/source-organization-20261202.zh.md) compares the paths before and after migration.
