# 看板记录与恢复

[English](recovery.md) | 中文

## 谁能确认写入

<a id="ledger-writes"></a>

每个看板服务将草稿登记、列排序和归档放入同一[账本写入队列](../../src/extensions/ledger.ts)。入队时固定账号，写入前后复核。排到队首才读取，保留此前的改动。[并发草稿与排序](../../src/extensions/project-assignment.test.ts) · [保留一条队列的理由](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.zh.md)

归档和草稿共用[导入差异检查](../../src/extensions/records.ts)，分别以批次 ID 和项目与请求 ID 组合匹配。

[看板服务](../../src/extensions/service.ts)分配卡片的新版本。[运行时存储适配器](../../src/runtime/board/storage.ts)按账号和用户隔离本地数据。本地编辑核对预期版本，同时发布记录和变更条目。[主机台账](../../src/extensions/task-store.ts)通过所属主机私有目录中的硬链接发布，并为台账版本和归档认领选取最大的有效序号。争用同一版本的写入方读回先提交者的操作 ID。两条路径都在更新内存记录前复核账号。离线卡片保留上次观测，会话处于活动还是归档状态，以 Codex 原生目录读回为准。[本地记录](../../src/extensions/records.ts) · [旧数据导入与回退](../../src/migration/README.zh.md)

## 归档与核对

用户点击归档时，操作 ID 绑定当时的卡片版本与输入。[归档账本](../../src/extensions/archive.ts)先写入 `pending`，再发送原生请求。在主机任务模式下，各设备按线程争用独立的归档认领。认领序号从零开始，按选中的文件名核对是否结清。发送方收到回执后随即在归档目录中读到该会话，才记为 `archived`。回执丢失后通过读回确认，或稍后核对待处理项时确认，均记为 `verified`。

超时、断线或重启后，待核对项回到所属主机查询。重放同一操作 ID 不会再次发送，确认遭拒后可另行发起新操作。上次认领结清且会话已恢复时，即使输入版本相同，用户也可以重新归档。[看板服务](../../src/extensions/service.ts)在原生写入前核对账号、连接、卡片、位置与当前输入。原生回执和目录读回各自返回后，账本在写入结果前再次核对发起操作的账号。

归档历史和单会话读取都按账本顺序取首条已确认的回执。

## 恢复与验证

恢复会话时，先保存目标状态，在发送原生取消归档请求前写入 `sent`。明确失败后可清除此标记以供重试。回执不明时，后续请求先查活动目录。已有 `sent` 且仍未查到活动会话时，操作保持待核对。读到活动会话后可以继续落位。[恢复实现](../../src/extensions/service.ts)

[归档回归](../../src/extensions/archive.test.ts)覆盖重开待核对批次、主机不可用、账号切换与操作重放。[服务回归](../../src/extensions/discovery.test.ts)覆盖迟到的原生归档确认，以及恢复后输入版本相同的再次归档。恢复回执丢失后，服务重启回归验证读回已完成的取消归档、补齐落位，且原生恢复只发送一次。[冻结模型](../../acceptance/typescript-model.md)记录了模型覆盖范围。
