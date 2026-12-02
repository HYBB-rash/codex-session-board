# Public board access

English | [中文](README.zh.md)

<a id="public-access"></a>

## Route and authorize a request

The server sends preview and archive bodies only in [app-private MCP fields](mcp-result.ts). The embedded board handles tool errors first, then reads the operation’s truthy private value, truthy structured result, or JSON from the first text item. [Browser regression](../../acceptance/board-interaction.test.mjs)

The [board contract](../../docs/subsystems/session-board.md) identifies the desktop as the owner of live session operations. HTTP and MCP use the same [operation definitions](operation-registry.ts) and [argument validation](operations.ts). A packaged operation list that disagrees with the runtime prevents startup. In legacy MCP mode the same filtered list determines which tools can be advertised and called. [MCP dispatcher](mcp.ts) · [Transport regression tests](entrypoints.test.ts)

The [HTTP server](server.ts) checks loopback, Host and origin before dispatch. A browser POST needs the current request token. Service stop and migration routes require the client bearer token from the private receipt, including migration preview. A browser request token cannot grant this privilege. Public `/api/info` omits the process and service identity details available to the authenticated client. [Origin and write acceptance](../../acceptance/public-operations.test.mjs) · [Migration authorization test](entrypoints.test.ts)

## Verify the instance, then the account

The [instance and account contract](../../docs/subsystems/desktop-requests.md#instance-account) uses [client receipt checks](client.ts) because a replacement process can reuse a port. `dispatch` checks the account after a live reply or desktop disconnection. Other request errors propagate directly. The [private receipt reader](service/private-file.ts) treats only `ENOENT` at open as an absent file. [Instance tests](service/identity.test.ts) · [Account-switch tests](entrypoints.test.ts)

Only the snapshot operation can use the [offline cache](cache.ts) when the desktop is unavailable. Its account must match. Active and archived cache entries share the board's [read-only access and presence fields](../extensions/placement.ts), and stale side-chat activity is discarded. A preview still requires the desktop, as do writes. The test `offline account-specific snapshots never reissue writes or previews` exercises these distinctions. The [public operation fixtures](../../acceptance/public-operations.test.mjs) verify shared state through both transports. Current-candidate desktop checks and their limits are tracked in the [acceptance inventory](../../acceptance/candidate-map.json).
