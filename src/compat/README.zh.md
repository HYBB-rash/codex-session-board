# 看板公开入口

[English](README.md) | 中文

<a id="public-access"></a>

## 分派请求与核对权限

服务端仅在 [MCP 应用私有字段](mcp-result.ts)传回回复预览和归档正文。内嵌看板先处理工具错误，成功时依次取本操作的真值私有结果、真值结构化结果或首个文本项的 JSON。[浏览器回归](../../acceptance/board-interaction.test.mjs)

[看板契约](../../docs/subsystems/session-board.zh.md)规定实时会话操作由当前桌面执行。HTTP 和 MCP 共用[操作定义](operation-registry.ts)和[参数校验](operations.ts)。随包操作清单与运行时不一致时不能启动。旧版 MCP 模式用同一份筛选结果决定哪些工具可见、哪些可以调用。[MCP 分派](mcp.ts) · [传输层回归](entrypoints.test.ts)

[HTTP 服务](server.ts)在分派前核对回环地址、Host 和请求来源。浏览器发出 POST 需要当前请求令牌。停止服务和访问迁移接口需要私有凭证中的客户端 bearer 令牌，迁移预览也受此限制。浏览器请求令牌不能授予这些权限。公开的 `/api/info` 省略进程和服务身份详情，已认证客户端可以取得这些字段。[来源与写入验收](../../acceptance/public-operations.test.mjs) · [迁移权限回归](entrypoints.test.ts)

## 核对实例与账号

[服务实例与看板账号](../../docs/subsystems/desktop-requests.zh.md#instance-account)分别由[客户端凭证核验](client.ts)和 `dispatch` 的异步返回检查落实。端口可被替代进程复用。核对[服务凭证](service/receipt.ts)、[实例测试](service/identity.test.ts)和[账号切换回归](entrypoints.test.ts) `a pending offline response cannot fall back to the previous account's snapshot`。

桌面不可用时，只有快照操作可以读取[离线缓存](cache.ts)，且账号必须匹配。缓存中的活动和已归档卡片共用看板的[只读权限和目录确认字段](../extensions/placement.ts)，过期的侧边会话活动会被移除。预览和写入仍需要桌面。`offline account-specific snapshots never reissue writes or previews` 验证了这些区别。[公开操作夹具](../../acceptance/public-operations.test.mjs)通过两种传输验证共享状态，当前候选的桌面实测范围及缺口见[验收清单](../../acceptance/candidate-map.json)。
