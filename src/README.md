# Source map

English | [中文](README.zh.md)

## Module ownership

| Directory | Responsibility |
| --- | --- |
| [bin](bin) | Installer CLI and public session board CLI. |
| [installer](installer) | Copy and in-place deployments, release selection, and restoration. |
| [runtime](runtime) | Electron main and preload integration, local services, and persisted board data. |
| [extensions](extensions) | Desktop adapter, board operations, placement, archiving, and activity. |
| [compat](compat) | Web, CLI, and MCP compatibility APIs and cache. |
| [ui](ui) | Native sidebar, board, and standalone web entry. |
| [migration](migration) | Import and rollback for legacy board data. |

See the [architecture](../docs/architecture.md) for startup order and the cross-module contract.
