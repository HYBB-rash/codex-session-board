# Desktop runtime

English | [中文](README.zh.md)

## Follow a request

Summaries and tabs share the right pane. [Controls](conversation-actions.ts) stay outside the [frame](../../docs/subsystems/session-board.md#native-overlay-focus). Separate [board compositing](host.ts) prevents stale pixels. Full-panel scrims can intercept [wheel input](../../acceptance/verify-host-mount.mjs) through cutouts.

[Controller](../installer/official/board.ts) relays per document. [Preload](preload.ts) owns services and mounting reports. [Requests](../../docs/subsystems/desktop-requests.md) · [Recovery](../../docs/subsystems/recovery.md)

[New sessions](board/navigation.ts) retain native editing, attachments, Worktrees, approval, submission and stop. [Observation](board/native-send.ts) triggers readback without resending. [Boundary](../../scripts/check-composer-boundary.mjs) · [Disconnect](../../acceptance/preload-disconnect-fixture.cjs) and [reentry](../../acceptance/preload-reentry-fixture.cjs) simulate controls. Verify execution on-device.

[Local stops](board/window-stop.ts) require a trusted click then a [fresh acknowledgement](window-stop-marker.ts) on the same active turn and connection. The host verifies termination. [Field limits](../../acceptance/official-window-fedora-20261214.zh.md)

[Native indicators](window-indicators.ts) follow window ownership. Side chat changes trigger readback only. Visibility grants no actions.

The [renderer](../ui/entry/official/inject.ts) retires on heartbeat expiry.

Abort clears [timeouts](requests.ts) synchronously. Callers reclaim late resources, including pending [connections](../installer/official/attach.ts). [Tests](../installer/official/launch.test.ts)

[Window archive](window-archive.ts) uses native impact checks, confirmation and undo. Noninteractive callers defer required confirmation to Desktop. [Work readback](../../docs/subsystems/session-board.md#cloud-archive-recovery)
