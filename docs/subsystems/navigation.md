# Native navigation and layout contract

English | [中文](navigation.zh.md)

## Window and mount ownership

The [public types](../../src/navigation/contract.ts) serve extension pages in enhanced native windows. Each window owns an independent host and each mount receives a new `NavigationLayout`. The host owns route subscriptions, native container discovery, page placement, overlays, and focus. The feature creates content in its own container and returns a disposer from the mount callback. Closing the window, replacing preload, or retiring the mounted page releases that generation. Disposal is idempotent. A native rerender within the same page repositions the existing content.

`signal` aborts at the end of a mount. Leaving the old target uses `target-changed`. Explicit closure or unload uses `closed`. Late navigation receipts can settle the original call. The disposed layout and its focus stay retired.

## Navigation

`navigation.open` uses a verified account, host, and thread identity to open a local or remote App Server conversation. `opened` means the host accepted the request. Use `status` or a subscription to confirm the displayed conversation. `status` compares the current conversation identity and returns `unavailable` while observation is unavailable. Cloud cards retain their account and project checks and reuse the same overlay once navigated. While a card is opening, dismissing its overlay releases the current open immediately. The App checks the cloud card’s own overlay before dispatching native navigation. A cloud card request that has not returned within 15 seconds closes its overlay and allows a retry.

`subscribe` supplies a synchronous snapshot, which can initially be `unavailable`. Subscribing to an ended instance synchronously reports `end`. Later callbacks can be synchronous and reentrant. Unsubscribing inside a callback prevents subsequent deliveries. `native-navigation` is a route change outside requests and protections owned by this mount. It retires the wide board. The narrow board keeps its existing dismissal rules. `draft-submitted` denotes native first-message progress and may report a temporary draft before the real thread. `protectArchive` covers the host returning home after archiving the current Codex, Chat, or Work target while the wide board is open. Call the returned disposer to release that protection.

## Layout

`openConversation` accepts a known card target or launches a native editor for a new conversation or TODO. As soon as the native content is ready, the host displays it and releases the loading panel and its entrance animation. `unavailable` covers a missing layout surface or an occupied overlay. A remote target requiring registration returns `registration`. Other host operation errors reach the caller. `setConversationExpanded` switches the confirmed current conversation between floating and expanded layout and returns whether the request applied. On a wide board, `collapse` returns to the native sidebar. When dismissing an overlay or rolling back an open error, the adapter uses the caller's `restoreFocus` if supplied. The default focuses the connected origin or the replacement control for the same card. When the page retires, the overlay releases and the native destination owns focus.

The [host](../../src/runtime/host.ts) and [route adapter](../../src/extensions/desktop/conversation-route.ts) own native nodes, route objects, and window integration. The board uses the [feature binding](../../src/runtime/board/navigation.ts). The board service retains account and card authorization.

## Feature integration

Pass the mounted `layout.navigation` to [followConversation](../../src/navigation/examples/follow-conversation.ts). The example observes conversation identity, replaces resources on changes, and releases them on native navigation, mount end, or an explicit stop. The caller supplies resource acquisition and disposal functions that return normally.

```ts
const stop = followConversation(layout.navigation, acquireConversationResource);
// Return stop as the feature disposer.
```
