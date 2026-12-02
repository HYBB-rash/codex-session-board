# 看板服务

[English](README.md) | 中文

## 从事件到卡片

从 `createBoardService` 的 `observeThread` 跟踪后台扫描，从 `updateSession` 跟踪人工保存。改动其中一条路径前，先读[输入、阶段与标题契约](../../docs/subsystems/board-edits.zh.md)。页面提交和宿主存储都会受影响。

宿主扫描一次遍历可写会话，分配到实时观察或历史补读。只有前十二条可写会话能仅凭近期更新进入实时观察。收到变化通知或尚待核对的会话各有独立条件。 [扫描回归](discovery.test.ts)

`turnInput` 只使用轮次及已加载的用户消息 ID，并先排序。未加载的消息列表、输出文本和仅有轮次 ID 都不能证明新输入，否则普通刷新就会使表单过期。核对[轮次投影](activity.ts)、[服务](service.ts)和[冻结模型适配器](../../acceptance/typescript-adapter.mjs)的 `input_ids_ignore_order_and_assistant_updates`。

写入、归档认领、重放及恢复见[看板记录与恢复](../../docs/subsystems/recovery.zh.md)，旧库投影见[迁移模块](../migration/README.zh.md)。归档迁移预览保留账本顺序，离线时同 ID 的任务缓存卡片优先于旧库缓存卡片。

[配置读取器](settings.ts)按同一份清单校验和返回支持的字段，旧配置中已退役的选项不会生效。

修改 `desktop/connection.ts` 的回执分派或连接失效逻辑前，读[桌面请求与连接归属](../../docs/subsystems/desktop-requests.zh.md)。
