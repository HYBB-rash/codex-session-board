# Desktop runtime

English | [中文](README.zh.md)

## Follow a request

The [window host](host.ts) shares clip and shadow bounds. Floating removes native sidebar clipping and title inset, and hides window navigation. See [navigation and dismissal focus](../../docs/subsystems/session-board.md#native-overlay-focus).

Codex sizes inline summaries and their transcript spacing. The board widens the overlay and reserves transcript space for popovers.

The [main entry](main.ts) relays public operations through `createBoardBroker`. The [preload](preload.ts) connects the desktop and board service. See [request IDs, timeouts, window replacement and reconnect](../../docs/subsystems/desktop-requests.md) and [storage, lost acknowledgments and recovery](../../docs/subsystems/recovery.md).

Electron supplies development types. The installed Codex desktop supplies the runtime.

Startup shares [metadata parsing](../installer/detect.ts) with installer detection. On macOS, startup reads the version from the running application.

`withTimeout` clears its own timer. The underlying promise can keep running after timeout. A new caller must account for ownership of resources, especially connections that were never handed off. [Request implementation](requests.ts) · [Official connection](../installer/official/attach.ts) · [Late handshake tests](../installer/official/launch.test.ts)
