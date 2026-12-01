# Source map

English | [中文](README.zh.md)

## Module ownership

| Directory | Responsibility |
| --- | --- |
| [bin](bin) | Installer CLI and public session board CLI. |
| [installer](installer/README.md) | Reviewed copy and RPM recovery, release selection and official-window handshakes. macOS signatures and Windows port ownership require host evidence. |
| [runtime](runtime) | Electron main and preload integration, local services, and persisted board data. |
| [extensions](extensions/README.md) | Reviewed edits, phase takeover, record publication and archive recovery. Cross-device timing and lost restore replies await verification. |
| [compat](compat) | Web, CLI, and MCP compatibility APIs and cache. |
| [ui](ui) | Native sidebar, board, and standalone web entry. |
| [migration](migration/README.md) | Reviewed legacy snapshots, explicit bindings, later overrides and rollback. Each database is backed up separately. |

See the [architecture](../docs/architecture.md) for startup order. This table also indexes the first maintenance review. Unmarked modules await review. Follow reviewed entries for evidence and outstanding checks.
