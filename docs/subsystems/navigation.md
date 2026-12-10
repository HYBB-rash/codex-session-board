# Native navigation and layout contract

English | [中文](navigation.zh.md)

## Window, mount, and navigation

A window can replace native nodes while keeping the feature mounted. It can also start a new mount before an older asynchronous request returns. The window host owns routing, overlays, and focus. The extension owns its own content. Each mount owns its drawer, overlay, and cleanup. A close callback can open a successor page, so the retiring mount releases its own resources. A late receipt can only finish the call that initiated it, keeping the active page available. [Window host](../../src/runtime/host.ts) · [Navigation acceptance](../../acceptance/navigation-layout-native-20261208.zh.md)

The native mode menu can render outside the sidebar, beyond the board overlay's reach. Shortcuts and the native command menu also invoke mode changes through the command registry. The window host guards verified mode entry points while the overlay is open. The board's route subscription owns the command registrations and reuses native command availability. Opening waits for that subscription handshake so registration cannot arrive after the overlay. [Command adapter](../../src/extensions/desktop/mode-commands.ts) · [Mode lock regression](../../acceptance/verify-host-mount.mjs)

The native composer can request focus when its layout changes size. The host suspends native interaction in the area covered by the board and releases focus control when the native conversation becomes available again. [Focus regression](../../acceptance/verify-host-mount.mjs)

## Request acceptance and page readiness

When the host accepts navigation, the page can still be loading or on a temporary draft route. Confirm the current session identity independently before treating it as displayed. Sending the first message can produce a final session in the same overlay. Archive protects the native return to home caused by that write to the current session. Other navigation hands control back to the host page. [Route adapter](../../src/extensions/desktop/conversation-route.ts) · [Public contract](../../src/navigation/contract.ts)

The cloud catalog identifies the conversation. A fresh App detail read authorizes opening and supplies the project route. Rate limiting delays that check. A first send just confirmed by the App can reuse the receipt from the current workspace visit. [Cloud board navigation](../../src/runtime/board/authority/cloud-board.ts)

Codex `thread/read` can return archived records. Opening requires an ID-scoped check of the host's active directory and a current connection at dispatch. The host's archive directory also authorizes reading and restoring external archives. Restore preserves native placement when prior placement lacks evidence. [Host navigation and archive](../../src/extensions/service.ts)

The App may acknowledge navigation before the cloud conversation appears. The overlay waits for the target to render in the main view, then watches turn status on that page so a previous conversation or a side chat cannot stand in for the target. [Window host](../../src/runtime/host.ts) · [Transition regression](../../acceptance/verify-host-mount.mjs)
