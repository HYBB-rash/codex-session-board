# 看板公开入口

[English](README.md) | 中文

<a id="public-access"></a>

## 分派请求与核对权限

服务端仅在 [MCP 应用私有字段](mcp-result.ts)传回回复预览和归档正文。内嵌看板先处理工具错误，成功时依次取本操作的真值私有结果、真值结构化结果或首个文本项的 JSON。[浏览器回归](../../acceptance/board-interaction.test.mjs)

[桌面端](../../docs/subsystems/session-board.zh.md)负责实时会话操作。HTTP 和 MCP 共用[操作定义](operation-registry.ts)和[参数校验](operations.ts)。随包清单与运行时不一致时不能启动。旧版 MCP 用同一份筛选结果决定可见和可调用的工具。HTTP、CLI 和 MCP 均无权代用户通过[原生归档确认](../runtime/window-archive.ts)。[分派](mcp.ts) · [回归](entrypoints.test.ts)

[HTTP 服务](server.ts)在分派前核对回环地址、Host 和请求来源。浏览器与 CLI 共用 [JSON 请求编码](http-request.ts)。浏览器 POST 使用当前请求令牌。HTTP 与 CLI 共用[迁移路由的方法定义](../extensions/migration-requests.ts)。停止服务和迁移操作（包括预览）需要私有凭证中的 bearer 令牌。已认证客户端可从 `/api/info` 取得进程和服务身份字段。[来源与写入验收](../../acceptance/public-operations.test.mjs) · [迁移权限回归](entrypoints.test.ts)

[协议检查](protocol.ts)在返回 HTTP、MCP 或 CLI 数据前拒绝带旧待办和历史状态的回复。已授权的旧待办路由返回 `410`。公开状态编辑只接收 Codex 操作意图。打开会话与连接设置都会导航，`SshSetup` 接收空对象，只确认打开设置。旧配置由[迁移命令](cli/config.ts)另存为只读核对输入。

## 核对实例与账号

[服务实例与看板账号](../../docs/subsystems/desktop-requests.zh.md#instance-account)由[客户端凭证核验](client.ts)和 `dispatch` 检查。端口可被替代进程复用。`dispatch` 在实时回执或桌面断线后核对账号，其余请求错误原样传回。[私有凭证读取器](service/private-file.ts)只将打开文件时的 `ENOENT` 视为凭证缺失。 [实例测试](service/identity.test.ts) · [账号切换回归](entrypoints.test.ts)

桌面入口不可用时，HTTP 和 MCP 只返回连接状态，活动、归档和恢复区均为空。看板服务停机后，浏览器和 MCP 共用同样的空快照。重连后读取当前看板，预览和写入仍需要在线桌面。[传输回归](entrypoints.test.ts) · [现场验收清单](../../acceptance/candidate-map.json)
