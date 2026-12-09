# 看板公开入口

[English](README.md) | 中文

<a id="public-access"></a>

## 分派请求与核对权限

服务端仅在 [MCP 应用私有字段](mcp-result.ts)传回回复预览和归档正文。内嵌看板先处理工具错误，成功时依次取本操作的真值私有结果、真值结构化结果或首个文本项的 JSON。[浏览器回归](../../acceptance/board-interaction.test.mjs)

[看板契约](../../docs/subsystems/session-board.zh.md)规定实时会话操作由当前桌面执行。HTTP 和 MCP 共用[操作定义](operation-registry.ts)和[参数校验](operations.ts)。随包操作清单与运行时不一致时不能启动。旧版 MCP 模式用同一份筛选结果决定哪些工具可见、哪些可以调用。[MCP 分派](mcp.ts) · [传输层回归](entrypoints.test.ts)

[HTTP 服务](server.ts)在分派前核对回环地址、Host 和请求来源。浏览器与 CLI 共用 [JSON 请求编码](http-request.ts)。浏览器 POST 使用当前请求令牌。HTTP 与 CLI 共用[迁移路由的方法定义](../extensions/migration-requests.ts)。停止服务和迁移操作（包括预览）需要私有凭证中的 bearer 令牌。已认证客户端可从 `/api/info` 取得进程和服务身份字段。[来源与写入验收](../../acceptance/public-operations.test.mjs) · [迁移权限回归](entrypoints.test.ts)

## 核对实例与账号

[服务实例与看板账号](../../docs/subsystems/desktop-requests.zh.md#instance-account)由[客户端凭证核验](client.ts)和 `dispatch` 检查。端口可被替代进程复用。`dispatch` 在实时回执或桌面断线后核对账号，其余请求错误原样传回。[私有凭证读取器](service/private-file.ts)只将打开文件时的 `ENOENT` 视为凭证缺失。 [实例测试](service/identity.test.ts) · [账号切换回归](entrypoints.test.ts)

旧快照入口仍可读取账号匹配的[离线缓存](cache.ts)。目标离线行为见[产品原则](../../docs/product-principles.zh.md#connectivity-and-recovery)。活动和已归档卡片共用[只读字段](../extensions/placement.ts)，并清除过期的侧边会话活动。活动卡片无效时拒绝整个快照。无效的归档行会被跳过，旧归档对象可以缺少 ID 或标题。预览和写入仍需要桌面。`offline account-specific snapshots never reissue writes or previews` 验证了此边界。[传输夹具](../../acceptance/public-operations.test.mjs) · [现场验收清单](../../acceptance/candidate-map.json)
