# Desktop runtime

English | [中文](README.zh.md)

## Follow a request

The [window host](host.ts) shares centered overlay bounds for clipping and shadow. Check [navigation and dismissal focus](../../docs/subsystems/session-board.md#native-overlay-focus).

The [main entry](main.ts) integrates with Electron. `createBoardBroker` relays public operations to a window and the [preload](preload.ts) connects the desktop and board service. Before changing request IDs, timeouts, window replacement or reconnect, read [desktop requests and connection ownership](../../docs/subsystems/desktop-requests.md). For storage adapters, lost acknowledgments and recovery, read [board records and recovery](../../docs/subsystems/recovery.md).

The development dependency on Electron provides the upstream TypeScript declarations. The installed Codex desktop supplies the runtime.

Startup shares [metadata parsing](../installer/detect.ts) with installer detection. On macOS, startup reads the version from the running application.

`withTimeout` clears its own timer. The underlying promise can keep running after timeout. A new caller must account for ownership of resources, especially connections that were never handed off. [Request implementation](requests.ts) · [Official connection](../installer/official/attach.ts) · [Late handshake tests](../installer/official/launch.test.ts)
