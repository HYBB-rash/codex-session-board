# Source map

English | [中文](README.zh.md)

## Module ownership

| Directory | Responsibility |
| --- | --- |
| [bin](bin/README.md) | Reviewed CLI reuse, stop and migration dispatch. Write constraints belong to the modules that execute the commands. |
| [installer](installer/README.md) | Standalone entries, stock host identity, socket ownership, document lifetime and runtime selection. An [independent tool](../recovery/README.md) preserves historical installations. |
| [runtime](runtime/README.md) | Window relay, epochs, timeouts and persistence. Isolated Electron tests cover same-document preload replacement and reconnect. Actual two-window misdelivery needs field evidence. |
| [extensions](extensions/README.md) | Reviewed edits, phase takeover, record publication and archive recovery. Restart after a lost restore reply has regression coverage. Cross-route Codex timing needs host evidence. |
| [compat](compat/README.md) | Reviewed HTTP, CLI and MCP authorization, operation inventory and offline snapshots. See the module's acceptance references for desktop disconnection evidence. |
| [i18n](i18n/core.ts) | Shared offline messages, locale matching and formatting. [UI lifecycle](ui/language.ts) and [command locale](i18n/command/locale.ts) own their inputs. |
| [ui](ui/README.md) | Reviewed page entry, drafts, previews and focus. Same-ID save failures across accounts and native focus during reconnect await verification. |
| [migration](migration/README.md) | Reviewed legacy snapshots, explicit bindings, later overrides and rollback. Each database is backed up separately. |

See the [product principles](../docs/product-principles.md) for target behavior and the [architecture](../docs/architecture.md) for cross-module design. Follow each entry for local mechanisms, contract owners, evidence and open guarantees. See the [independent walkthroughs](../acceptance/maintenance-review-20261202.zh.md) for modification scenarios and navigation fixes.

For changes spanning directories, start with [column sort compatibility and timing](../docs/subsystems/session-board.md#column-sort), [account ledger ordering](../docs/subsystems/recovery.md#ledger-writes), [persisted input identity](../docs/subsystems/board-edits.md), or [offline identity and binding](migration/README.md). The [source review](../acceptance/source-organization-20261202.zh.md) compares the paths before and after migration.

## Maintaining messages

Add a semantic key to a feature catalog under [i18n](i18n/common.ts). Supply whole sentences with the same named arguments for every locale. Use numeric `count` with the locale’s plural forms. Keep code and wire identities stable. Translate a known failure at the boundary using [diagnostics](i18n/diagnostics.ts). Pass a renderer to a long-lived notice so it can change language without repeating an operation.

For a new locale, register its BCP 47 tag and native name in [core](i18n/core.ts), fill the catalogs and check system launchers and installer resources. Run [catalog checks](../scripts/check-locales.mjs), type checking and [browser acceptance](../acceptance/board-interaction.test.mjs). Verify locale variants, fallback, accessibility and layout. Markdown pairing tracks editorial changes independently of runtime resources.
