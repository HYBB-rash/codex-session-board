# 主机任务状态迁移与回退

首次安装写入 `taskState=host`。已有目录缺少配置或未声明权威时自动按 `migration` 只读核对。旧五列、六列与 `taskSidebar` 不再选择管理路径。迁移将各访问端保存的记录导入会话所属主机。正式切换前，分别核对每台旧访问端的预览和目标主机已有版本。

## 隔离迁移预演

1. 解压候选包，用其 `node dist/bin/codex-enhancer.js install` 创建副本。测试账号只使用明确指定的测试会话。
2. 确认源安装、待验证的 Codex 数据目录以及账号。关闭各写入端，用只读备份保留原安装的 `state/session-board/`，以及各主机已有的 `enhancer-tasks-v1-<账号摘要>/`。目录尚未创建时记录这一事实。
3. 在隔离副本的 `state/session-board/config.json` 中设置 `"taskState": "migration"`。保留该文件的其他字段，继续用 `writableThreadIds` 限定可写的测试会话。
4. 启动副本，在包根目录取得预览。预览包含备注和原生归属，保存到访问受限的目录。

```bash
umask 077
node dist/bin/codex-enhancer.js task-migration preview > migration-preview.json
```

5. 按主机核对候选总数、`import`、`unchanged`、`review`、`conflict` 和 `missingLegacyRecords`。对每台旧访问端分别核对预览，保存出现分歧的原值。核对 `oldArchiveBatches` 中 `archived`、`active`、`unknown` 与旧回执状态。
6. 用该份预览的 `token` 提交。记录 `imported` 与 `pending`，再次预览并实际读回。源快照变化、目标已产生新版本或归档情况不明的项目，由操作者核对后再决定。

```bash
node dist/bin/codex-enhancer.js task-migration apply '<已核对预览的 token>' > migration-result.json
node dist/bin/codex-enhancer.js task-migration preview > migration-readback.json
```

| 旧记录 | 预演处理 |
| --- | --- |
| 可确认归属的旧业务分区 | 导入旧位置、备注和有效待处理原因。旧「进行中」和「已阻塞」保留在迁移清单中，正式看板用原生轮次核对。已确认空闲的历史会话显示为「待审阅」 |
| 无原生分区 | 保留未归列及备注 |
| 待判断、旧已完成、无法识别的分区、待处理原因缺失或失配 | 保留原件，在预览中单独核对，不创建活动状态 |
| 旧端与已存在的目标记录不同 | 两值保留在预览中，目标版本继续生效 |
| 原生归档且有旧记录 | 归属和归档均已确认时导入旧记录，保留备注。原生归档继续生效 |
| 断线主机 | 预览显示主机不可用。连接恢复后重新生成预览，核对候选及旧回执 |
| 在线但归属未验证 | 列入预览缺口 |
| 可能已发起的旧归档 | 显示原生核对结果，继续保留旧账本供人工核对 |

隔离验收中，将配置切到 `"taskState": "host"` 后重启，再在两个视图中确认读回。
正式切换前，逐项核对各端的导入缺口与冲突。

## 回退与保留新增修改

暂停各端写入后，先备份当前主机任务目录，再移除隔离安装配置中的 `taskState` 并重启。
旧看板重新读取原生分区与原有账本，主机任务目录保留切换后写入的所有已提交版本。
需要把切换后的修改继续用于旧看板时，通过备份中每个会话最新的版本逐条核对并录回。
恢复主机任务模式时应继续使用原主机目录，核对旧模式期间产生的分歧。
保留旧快照和切换后的快照，原生已归档的会话由 Codex 原生归档功能单独处理。

## 验收边界

使用 Codex 已连接的 SSH 或已配对的 Remote Control 主机进行隔离任务验收。依据[产品原则](../docs/product-principles.zh.md)分别核对目录读取、状态与备注写入、归档恢复、离线隐藏及重连逐会话读回。按路由核对实际数据目录及台账归属，再验证已证明能访问同一权威记录的管理写入。
`auth.json`、真实任务记录及含备注的迁移预览属于本地测试数据，候选包无需携带它们。
缺少归档回执且原生目录尚未确认时，重开后从会话所属主机复验待核对项，并检查原生写入次数。
