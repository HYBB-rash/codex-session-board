# Source map

English | [中文](README.zh.md)

## Module ownership

| Directory | Responsibility |
| --- | --- |
| [bin](bin/README.md) | Reviewed CLI reuse, stop and migration dispatch. Write constraints belong to the modules that execute the commands. |
| [installer](installer/README.md) | Reviewed copy and RPM recovery, release selection and official-window handshakes. macOS signatures and Windows port ownership require host evidence. |
| [runtime](runtime/README.md) | Reviewed window relay, epochs, timeouts and persistence entry points. Actual two-window misdelivery awaits verification. Same-document reinjection has a duplicate-subscription counterexample. |
| [extensions](extensions/README.md) | Reviewed edits, phase takeover, record publication and archive recovery. Cross-device timing and lost restore replies await verification. |
| [compat](compat/README.md) | Reviewed HTTP, CLI and MCP authorization, operation inventory and offline snapshots. See the module's acceptance references for desktop disconnection evidence. |
| [ui](ui) | Native sidebar, board, and standalone web entry. |
| [migration](migration/README.md) | Reviewed legacy snapshots, explicit bindings, later overrides and rollback. Each database is backed up separately. |

See the [architecture](../docs/architecture.md) for startup order. This table also indexes the first maintenance review. Unmarked modules await review. Follow reviewed entries for evidence and outstanding checks.
