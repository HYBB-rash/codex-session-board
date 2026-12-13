# Public board access

English | [中文](README.zh.md)

<a id="public-access"></a>

## Route and authorize a request

The server sends preview and archive bodies only in [app-private MCP fields](mcp-result.ts). The embedded board handles tool errors first, then reads the operation’s truthy private value, truthy structured result, or JSON from the first text item. [Browser regression](../../acceptance/board-interaction.test.mjs)

The [board contract](../../docs/subsystems/session-board.md) identifies the desktop as the owner of live session operations. HTTP and MCP use the same [operation definitions](operation-registry.ts) and [argument validation](operations.ts). A packaged operation list that disagrees with the runtime prevents startup. In legacy MCP mode the same filtered list determines which tools can be advertised and called. [MCP dispatcher](mcp.ts) · [Transport regression tests](entrypoints.test.ts)

The [HTTP server](server.ts) checks loopback, Host and origin. Browser and CLI share [JSON request encoding](http-request.ts). Browser POST uses a current request token. HTTP and CLI use the same [migration route methods](../extensions/migration-requests.ts). Stop and migration, including preview, require the private receipt's bearer token. Authenticated clients get process and service identity fields from `/api/info`. [Origin and write acceptance](../../acceptance/public-operations.test.mjs) · [Migration authorization test](entrypoints.test.ts)

[Protocol checks](protocol.ts) reject obsolete task and lifecycle replies before HTTP, MCP or CLI output. Authorized retired routes return `410`. Public edits accept Codex intents. Opening sessions or settings navigates. `SshSetup` accepts `{}` and confirms opening settings only. [Section export](cli/config.ts) produces read-only migration input.

## Verify the instance, then the account

The [instance and account contract](../../docs/subsystems/desktop-requests.md#instance-account) uses [client receipt checks](client.ts) because a replacement process can reuse a port. `dispatch` checks the account after a live reply or desktop disconnection. Other request errors propagate directly. The [private receipt reader](service/private-file.ts) treats only `ENOENT` at open as an absent file. [Instance tests](service/identity.test.ts) · [Account-switch tests](entrypoints.test.ts)

When the desktop endpoint becomes unavailable, HTTP and MCP return disconnected health with empty session views. The browser and MCP use the same empty snapshot if the board service itself stops. Reconnection reads the live board. Previews and writes require a live desktop. [Transport fixtures](entrypoints.test.ts) · [Live checks](../../acceptance/candidate-map.json)
