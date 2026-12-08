# Codex Enhancer architecture

English | [中文](architecture.zh.md)

## Startup and request flow

1. The [installer CLI](../src/bin/codex-enhancer.ts) selects the deployment. Copy mode prepares an isolated app and runtime. Fedora in-place mode registers a loader against a verified RPM build. Both use the same [startup archive loader detection and patching](../src/installer/todo-native.ts). Each keeps its own installation and recovery checks. The [project README](../README.md) owns the supported deployment and recovery procedures.
2. The [Electron main runtime](../src/runtime/main.ts) starts the extension and the local UI host. The [preload entry](../src/runtime/preload.ts) mounts the native sidebar and board and connects to the current desktop window. The build bundles [native desktop commands](../src/extensions/desktop/world.ts) for execution in the native window.
3. The [board service](../src/extensions/service.ts) reads or changes threads and sidebar sections through the desktop connection. See the [board boundaries](subsystems/session-board.md) for host identity, state ownership, and public operations.
4. The native page and the standalone web entry use the same board operations. CLI and MCP access them through the local compatibility bridge. The [source map](../src/README.md) identifies the modules responsible for each entry.

The desktop connection, Electron relay, and official launcher share [request timeouts and cleanup](../src/runtime/requests.ts). Before changing reply handling, check [desktop requests and connection ownership](subsystems/desktop-requests.md).

The installer CLI, local HTTP service and board runtime share the [migration operation registry](../src/extensions/migration-requests.ts). Before changing dispatch, check [public interface authorization](../src/compat/README.md#public-access).

The installer, migration commands and local service use the same [exclusive private file writer](../src/installer/system-files.ts) for migration files and receipt staging.

The compatibility bridge, runtime and installer share a [record shape check](../src/object.ts). Each reader validates the fields required by its own format.

The board uses the [native Composer contract](subsystems/composer.md) for TODO editing and submission. The installer owns build-specific bindings. Static matches and native behavior receipts carry separate evidence.

The task sidebar uses the [native sidebar contract](subsystems/sidebar.md) for placement and section visibility. The window host owns repositioning and release.

Native conversation overlays and board navigation use the [navigation and layout contract](subsystems/navigation.md). Each window owns its route subscriptions, overlays, and native mount resources.

## Verification

Use the root npm scripts for build, type checks, lint, and unit tests. [Acceptance](../acceptance/README.md) covers comparison with the frozen model and live desktop evidence. The [release gate](../acceptance/release-gate.md) defines the candidate evidence required for delivery.
