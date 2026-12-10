# 看板服务

[English](README.md) | 中文

## 从事件到卡片

从 `observeThread` 和 `updateSession` 跟踪[后台扫描与人工保存](../../docs/subsystems/board-edits.zh.md)。保存回执与快照共用会话链接的授权条件。

宿主扫描一次遍历可写会话，分配到实时观察或历史补读。只有前十二条可写会话能仅凭近期更新进入实时观察。收到变化通知或尚待核对的会话各有独立条件。 [扫描回归](discovery.test.ts)

[侧边会话扫描](side-chat-scan.ts)共用父会话查找。读回失败且原生目录未登记关系时，只有仍可见的旧根会话可以沿用。

卡片可用性、原生会话跳转、链接和优先级修改共用当前连接的目录查询。看板先列活跃卡片，随后跳过已列过同一 ID 的归档卡片。Remote Control 可以提供已确认的读取路由，SSH 链接和任务修改仍须各自核对权限。

[`turnInput`](activity.ts)要求已加载并排序的用户消息 ID 及其轮次，避免普通刷新使编辑过期。核对[冻结模型适配器](../../acceptance/typescript-adapter.mjs)的 `input_ids_ignore_order_and_assistant_updates`。

写入、归档认领、重放及恢复见[看板记录与恢复](../../docs/subsystems/recovery.zh.md)，旧库投影见[迁移模块](../migration/README.zh.md)。重连后，归档结果和迁移预览可再次读回账本保留的回执。

[原生 TODO 编辑器](../installer/todo-native-bridge.ts)在选取和保存附件时共用解码。编辑器和[宿主台账](session-authority/todo-store.ts)共用大小限制，并在各自边界校验附件。

[配置读取器](settings.ts)按同一份清单校验和返回支持的字段，旧配置中已退役的选项不会生效。

回执分派和连接失效见[桌面请求与连接归属](../../docs/subsystems/desktop-requests.zh.md)。
