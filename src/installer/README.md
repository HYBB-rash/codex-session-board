# Official window launcher

English | [中文](README.zh.md)

## Single product entry

[Trial services](../compat/service/identity.ts) check the [desktop manifest](release/desktop.ts). Preserve [user data](desktop-layout.ts). [Notifications](official/client-updates.ts) never authorize builds.

The [CLI](../bin/codex-enhancer.ts) routes `install`, `start`, `status` and `stop` through official windows. Startup checks [per-user exclusion and risk acceptance](official/control.ts), the default profile and the [stock build](official/launch.ts). Alternate profiles and ordinary running instances are excluded. Stop requests retire only the matching controller.

[Mac](official/mac-host.ts) checks signature, architecture, sealed resources and user. [Windows](official/windows-host.ts) checks Store registration and digests, then activates the registered [application ID](official/windows-activation.ts). The launcher pins the full package name and file digests before activation. A Store update during activation blocks attachment. The new window may already have debugging enabled. Save your work, quit the official client completely, check that the listener is gone and reopen it from the official icon. [Fedora](official/linux-host.ts) retains shared read-only [RPM checks](in-place/target.ts). The [desktop installer](official/linux-install.ts) manages only the enhanced icon and preserves custom entries on conflict.

## Attaching to the official window

A [launch receipt](official/launch.ts) requires a live process, listener checks and [connected endpoints](official/attach.ts). Loopback leaves debugging clients unauthenticated. The [main document](official/document.ts) scopes execution and messages. The [controller](official/board.ts) checks the account, actual mount and heartbeats. Switching windows grants no authority from a previous window. Unverifiable conditions leave the original application available.

Fedora forks briefly share their parent’s image and arguments. [Startup](official/linux-launch.ts) waits for direct children to initialize, rejects unrelated instances and proceeds only with the original process alone. On Wayland the [enhanced launch](official/linux-launch.ts) adds three Wayland IME flags; X11 unchanged.

On Fedora, discovery sockets and inherited descriptors may disappear [mid-sample](official/linux-process.ts). Recheck only original connections, requiring identical listener or paired page identities. New discovery cannot extend the check. Missing primary ownership, live foreign holders or access denial block attachment.

[Mac checks](official/mac-network.ts) require one IPv4 loopback listener. Compare `nettop`, `lsof` and available `netstat` rows. For the pinned host and CUAService only, the [native check](official/mac-listener.c) verifies process births, images, live signatures and kernel object identity for the inherited listener. Missing evidence blocks attachment. Only the main process may own the server end of each established connection.

[Windows shortcut](official/windows-shortcut.ts) updates require the original directory, file identity and digest. Even a [single page attachment](official/launch.test.ts) can overlap the next discovery cycle. Synchronous controller and peer checks wait for pending target reads to avoid blocking their responses, then recheck receipts and ownership. First mount and reconnection have separate deadlines. The [log](official/trace.ts) correlates handoff, document generations, page retirement and the first controller stop reason by run. Process exit is recorded separately.

## Switching the board runtime

The [manifest](release/manifest.ts) binds window protocol, platform and required payload. The [release store](release/store.ts) checks files and pointers. The desktop entry pins a verified launcher that checks the selected release on startup. After controller retirement a [runtime-only update](official/linux-install.ts) can preserve the official process hosting a running agent. Retain the release named by the shortcut. Stock updates invalidate build evidence. Internal SHA-256 checks provide no publisher signature.

<a id="package-origin"></a>

[Packaging](release/package.ts) rejects retired components. Other stale files could still match a newly generated manifest. Compare against a clean build of the same commit for attribution. [Cleanup](../../scripts/emit-node.mjs) · [File comparison](../../acceptance/architecture-receipt-20261202.zh.md#干净构建补验)

## Legacy installations and recovery

The [independent recovery kit](../../recovery/README.md) checks historical installations and preservation materials offline. Historical modules remain for old formats, signature checks and upgrade counterexamples. The product CLI cannot dispatch their installation, patching, signing or data transfer routes. Keep old data separate from current journals.

## Limits of the evidence

The [phase record](../../acceptance/official-window-phase1-20261214.zh.md) distinguishes local tests, original hosts, outstanding checks and the next gate. [Usage](../../README.md) · [Release gate](../../acceptance/release-gate.md)
