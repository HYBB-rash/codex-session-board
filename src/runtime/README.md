# Desktop runtime

English | [中文](README.zh.md)

## Follow a request

The [host](host.ts) aligns clipping and shadows. [Floating](../../docs/subsystems/session-board.md#native-overlay-focus) removes sidebar clipping, title inset and window navigation. Codex sizes inline summaries. The board widens overlays for popovers.

[Controller](../installer/official/board.ts) relays per document. [Preload](preload.ts) owns services and reports mounting. [Requests](../../docs/subsystems/desktop-requests.md) · [Recovery](../../docs/subsystems/recovery.md)

[New sessions](board/navigation.ts) use native editing, attachments, Worktrees, approval, submission and stop. [Observation](board/native-send.ts) triggers readback without resending. [Boundary](../../scripts/check-composer-boundary.mjs) · [Disconnect](../../acceptance/preload-disconnect-fixture.cjs) and [reentry](../../acceptance/preload-reentry-fixture.cjs) simulate desktop controls. Verify execution on-device.

The [window observer](board/window-stop.ts) attributes local stops only when a trusted click precedes a [fresh native acknowledgement](window-stop-marker.ts) for the same active turn and connection. The host independently verifies termination. [Field limits](../../acceptance/official-window-fedora-20261214.zh.md)

The [renderer](../ui/entry/official/inject.ts) retires on heartbeat expiry.

Abort clears the [timeout](requests.ts) synchronously. Callers still own late resources, including [connections](../installer/official/attach.ts) awaiting handoff. [Tests](../installer/official/launch.test.ts)

[Window archive](window-archive.ts) uses native impact checks, confirmation and undo. Noninteractive callers defer required confirmation to Desktop. [Chat and Work readback](../../docs/subsystems/session-board.md#cloud-archive-recovery)
