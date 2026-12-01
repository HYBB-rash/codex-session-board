# Codex Enhancer architecture

English | [中文](architecture.zh.md)

## Startup and request flow

1. The [installer CLI](../src/bin/codex-enhancer.ts) selects the deployment. Copy mode prepares an isolated app and runtime. Fedora in-place mode registers a loader against a verified RPM build. Both use the same [startup archive loader detection and patching](../src/installer/todo-native.ts). Each keeps its own installation and recovery checks. The [project README](../README.md) owns the supported deployment and recovery procedures.
2. The [Electron main runtime](../src/runtime/main.ts) starts the extension and the local UI host. The [preload entry](../src/runtime/preload.ts) mounts the native sidebar and board and connects to the current desktop window. The build bundles [native desktop commands](../src/extensions/desktop/world.ts) for execution in the native window.
3. The [board service](../src/extensions/service.ts) reads or changes threads and sidebar sections through the desktop connection. See the [board boundaries](subsystems/session-board.md) for host identity, state ownership, and public operations.
4. The native page and the standalone web entry use the same board operations. CLI and MCP access them through the local compatibility bridge. The [source map](../src/README.md) identifies the modules responsible for each entry.

The desktop connection, Electron relay, and official launcher share [request timeouts and cleanup](../src/runtime/requests.ts). App Server replies are checked against the requested host. Electron relay replies must come from the window that received the request.

The installer CLI, local HTTP service, and board runtime share [legacy migration routes](../src/extensions/migration-requests.ts). HTTP migration requests require the bridge token. Apply and rollback operations also check the preview confirmation value.

## Verification

Use the root npm scripts for build, type checks, lint, and unit tests. [Acceptance](../acceptance/README.md) covers comparison with the frozen model and live desktop evidence. The [release gate](../acceptance/release-gate.md) defines the candidate evidence required for delivery.
