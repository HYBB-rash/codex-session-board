# Public board access

English | [中文](README.zh.md)

<a id="public-access"></a>

## Route and authorize a request

The server sends preview and archive bodies only in [app-private MCP fields](mcp-result.ts). The embedded board handles tool errors first, then reads the operation’s truthy private value, truthy structured result, or JSON from the first text item. [Browser regression](../../acceptance/board-interaction.test.mjs)

The [board contract](../../docs/subsystems/session-board.md) identifies the desktop as the owner of live session operations. HTTP and MCP use the same [operation definitions](operation-registry.ts) and [argument validation](operations.ts). A packaged operation list that disagrees with the runtime prevents startup. In legacy MCP mode the same filtered list determines which tools can be advertised and called. [MCP dispatcher](mcp.ts) · [Transport regression tests](entrypoints.test.ts)

The [HTTP server](server.ts) checks loopback, Host and origin. Browser and CLI share [JSON request encoding](http-request.ts). Browser POST uses a current request token. HTTP and CLI use the same [migration route methods](../extensions/migration-requests.ts). Stop and migration, including preview, require the private receipt's bearer token. Authenticated clients get process and service identity fields from `/api/info`. [Origin and write acceptance](../../acceptance/public-operations.test.mjs) · [Migration authorization test](entrypoints.test.ts)

## Verify the instance, then the account

The [instance and account contract](../../docs/subsystems/desktop-requests.md#instance-account) uses [client receipt checks](client.ts) because a replacement process can reuse a port. `dispatch` checks the account after a live reply or desktop disconnection. Other request errors propagate directly. The [private receipt reader](service/private-file.ts) treats only `ENOENT` at open as an absent file. [Instance tests](service/identity.test.ts) · [Account-switch tests](entrypoints.test.ts)

The legacy snapshot path still uses the account-matched [offline cache](cache.ts). The target offline behavior is defined by the [product principles](../../docs/product-principles.md#connectivity-and-recovery). Active and archived cards share one [read-only projection](../extensions/placement.ts) that clears stale side-chat activity. An invalid active card rejects the snapshot. Invalid archive rows are skipped and historical archive objects can omit an ID or title. Previews and writes require the desktop. Test `offline account-specific snapshots never reissue writes or previews` covers this boundary. [Transport fixtures](../../acceptance/public-operations.test.mjs) · [Live checks](../../acceptance/candidate-map.json)
