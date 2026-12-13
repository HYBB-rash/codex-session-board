# Native navigation and layout contract

English | [中文](navigation.zh.md)

## Window, mount, and navigation

A window can replace native nodes while keeping the feature mounted. It can also start a new mount before an older asynchronous request returns. The window host owns routing, overlays, and focus. The extension owns its own content. Each mount owns its drawer, overlay, and cleanup. A close callback can open a successor page, so the retiring mount releases its own resources. A late receipt can only finish the call that initiated it, keeping the active page available. [Window host](../../src/runtime/host.ts) · [Navigation acceptance](../../acceptance/navigation-layout-native-20261208.zh.md)

Each opening reuses the board with a fresh [navigation identity](../../src/runtime/navigation-access.ts). Collapse releases that subscription so late opens cannot affect a later visit. The host records focus inside the board's shadow root because internal focus changes can be retargeted. A column can briefly become too short to scroll during recovery. The [layout](../../src/ui/layout.ts) keeps the reading position until the affected sessions are checked, unless the user scrolls or resets the column. [Drawer checks](../../acceptance/native-drawer.zh.md)

[Interaction decisions](../../src/navigation/interaction.ts) are shared by the host, mode menu and commands. The caller samples the current surface, edit and popup before acting. Dispatch once to the selected owner, even if handling the input changes the visible surface. The caller owns mode and mount state. [Decision tests](../../src/navigation/interaction.test.ts)

The native composer can register a window capture listener before the UI attaches. `inert` cannot stop it. While the board owns Escape, the [window dispatcher](../../src/runtime/interactions.ts) uses the native Escape boundary and retains protection for a held key until release or loss of focus. Native inline editors and popups handle their own dismissal. The dispatcher stops events it consumes before changing the surface.

The native mode menu can render outside the sidebar. A custom shortcut can also invoke a command directly. The first main conversation or workspace subscription installs one set of [command guards](../../src/extensions/desktop/mode-commands.ts) for the document. A cancelable DOM event synchronously checks permission with the UI host. Guards retain native command availability. The host unregisters them on retirement so opening the drawer cannot accumulate handlers. Window shutdown and access revocation still release invalid surfaces. [Host regression](../../acceptance/verify-host-mount.mjs)

The native composer can request focus when its layout changes size. The host suspends native interaction in the area covered by the board and releases focus control when the native conversation becomes available again. [Focus regression](../../acceptance/verify-host-mount.mjs)

## Request acceptance and page readiness

When the host accepts navigation, the page can still be loading or on a temporary draft route. Confirm the current session identity independently before treating it as displayed. Sending the first message can produce a final session in the same overlay. Archive protects the native return to home caused by that write to the current session. Other navigation hands control back to the host page. [Route adapter](../../src/extensions/desktop/conversation-route.ts) · [Public contract](../../src/navigation/contract.ts)

Creating a native conversation from the board can change the official mode before the navigation receipt arrives. [Interaction permissions](../../src/runtime/host.ts) protect the current UI from submission until the overlay takes over. During that interval the native change updates the underlying choice and keeps Enhancer selected. [Native draft and first turn checks](../../acceptance/live/sidebar/native-navigation.mjs)

Before navigation, Chat and Work recheck the window’s catalog, turn and project. The client can append a name to the project ID. The overlay stays open when the client replaces only this name and preserves the full project ID, conversation ID and query string. Missing details wait for the native page to load without a separate cloud request. [Cloud navigation](../../src/extensions/desktop/cloud.ts) · [Project route regression](../../src/extensions/desktop/conversation-route.test.ts)

When a user opens a previously verified Codex session during a background recheck, the [service](../../src/extensions/service.ts) can wait for that session’s result. Reconfirm the account visit, host connection and active listing before navigation. Unmounting the overlay cancels its [navigation attempt](../../src/runtime/preload.ts) while the check continues. Initial recovery and failed reads still block opening. [Timing tests](../../src/extensions/discovery.test.ts)

The [window service](../../src/runtime/preload.ts) binds each overlay to its original Codex connection generation or Chat / Work workspace visit. Disconnecting removes the source card, so closing the overlay returns focus to the board refresh button. The native client retains its mounted editor.

Codex `thread/read` can return archived records. Opening requires an ID-scoped check of the host's active directory and a current connection at dispatch. The host's archive directory also authorizes reading and restoring external archives. Restore preserves native placement when prior placement lacks evidence. [Host navigation and archive](../../src/extensions/service.ts)

The App may acknowledge navigation before the cloud conversation appears. Even after the route acquires the final ID, the main composer can retain a local draft ID. The [main conversation observer](../../src/extensions/desktop/main-conversation.ts) verifies the single marker in the active main area against the client’s mapping. The overlay and sidebar use that identity. Hidden pages, side panels and unconfirmed mappings cannot establish readiness. The [board contract](session-board.md#client-data) requires separate turn verification. [Transition regression](../../acceptance/verify-host-mount.mjs)
