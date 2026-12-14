# 看板服务

[English](README.md) | 中文

## 从事件到卡片

从 `observeThread` 和 `updateSession` 跟踪[后台扫描与人工保存](../../docs/subsystems/board-edits.zh.md)。保存回执与快照共用会话链接的授权条件。

[窗口通知](../runtime/board/observation.ts)唤醒定向核对，冷启动和漏报靠[有界补查](discovery.test.ts)。[索引补建](history-index.ts)不能授予管理资格。同一有效连接切换阶段时，账本读回前只沿用上一列，暂停写入。核对失败的会话才进入恢复区。

[侧边会话扫描](side-chat-scan.ts)共用父会话查找。读回失败且原生目录未登记关系时，只有仍可见的旧根会话可以沿用。

卡片可用性、原生会话跳转、链接和优先级修改共用当前连接的目录查询。看板先列活跃卡片，随后跳过已列过同一 ID 的归档卡片。Remote Control 可以提供已确认的读取路由，SSH 链接和任务修改仍须各自核对权限。

[`turnInput`](activity.ts)要求已加载并排序的用户消息 ID 及其轮次，避免普通刷新使编辑过期。对应行为由生产模块测试覆盖，包括顺序变化、助手输出和未完成读取。

[原生归档](../runtime/window-archive.ts)承担确认和执行，写入、认领、重放及恢复见[看板记录与恢复](../../docs/subsystems/recovery.zh.md)，旧库投影见[迁移模块](../migration/README.zh.md)。重连后，归档结果和迁移预览可再次读回账本保留的回执。

[优先级](session-authority/priority.ts)按会话提交。旧数据见[保全工具](../../scripts/session-retirement.md)。

[配置读取器](settings.ts)按同一份清单校验和返回支持的字段，旧配置中已退役的选项不会生效。

回执分派和连接失效见[桌面请求与连接归属](../../docs/subsystems/desktop-requests.zh.md)。
