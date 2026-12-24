# 看板记录与恢复

[English](recovery.md) | 中文

## 写入的竞争范围

<a id="ledger-writes"></a>

草稿、排序和恢复都可能提交整份账号账本。共用队列在操作开始时读取最新账本，账号访问结束时撤销原来排队的操作。已经发出的写入若在回到原账号后完成，看板为当前访问重新读取权威账本。同一安装内，账号账本和项目日志分别持锁提交，任务台账的版本由目标主机裁定。[队列取舍](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.zh.md) · [账本竞争](../../acceptance/shared-ledger.test.mjs) · [项目竞争](../../acceptance/shared-session-records.test.mjs)

Codex 会话由[账号和用户](../../src/extensions/desktop/identity.ts)、宿主账本和会话 UUID 确定。保留原路由和原表单含 `sectionVersion` 才能复用[操作 ID](../../src/extensions/session-authority/task-store.ts)。[重放](../../acceptance/local-host-commits.test.mjs)核对下一版的账本、操作和决定内容，返回最新状态。冲突须重新确认。过期表单不能再发布。SSH 卡片[归并到本机](../../acceptance/cross-route-authority.zh.md)后，原请求只能核对已提交的结果。

## 归档与核对

Codex 归档沿用原生侧栏的失败语义。当前连接明确失败时恢复卡片并释放本次认领。断线丢失回执时也恢复展示，后台只读回、不重发。未获成功回执的尝试结束后，须在原账号与主机复验活动目录命中、归档目录缺席，才能按未生效结清。仅超时或目录缺项不足以解除认领。会话恢复后同一输入仍可再次归档，旧操作 ID 只核对它原先的结果。结果由宿主读回。[归档回归](../../src/extensions/archive.test.ts) · [同输入重新归档](../../src/extensions/discovery.test.ts)

原生归档提示早于目录读回，快速撤销可让两次目录查询都只看见活动会话。仅凭缺项无法区分撤销和延迟。须把[本次撤销回执](../../src/runtime/window-archive.ts)与同一访问下互不冲突的活动、归档目录配对。

归档发出时沿用原连接和账号访问。普通账本访问须核对当前账号。明确失败由账本在锁内核对原登记后结清，结果不明时等待读回。回执保留位置和输入。[账号与登记回归](../../src/installer/official/cloud-board.test.ts)

每条云端会话的未决写入只由一个写端持有。核实结果落盘后才能结清意图。[Work 写入核对](session-board.zh.md#cloud-archive-recovery) · [读回回归](../../src/installer/official/cloud-board.test.ts) · [跨进程写入](../../src/runtime/board/authority/cloud-write-journal.test.ts)

## 恢复与验证

原生取消归档与恢复看板位置分属两次提交。发送前先登记目标位置和本次尝试，再核对原账号访问与归档目录。确定未发出或明确被拒绝时，只清除本次登记。结果不明时须读回活动目录才能继续落位，旧版登记也能通过读回恢复。[恢复回归](../../src/extensions/discovery.test.ts)

## 宿主会话恢复

重启和重连后按当前分支核实轮次。原生打开依赖身份和目录。确无首轮时可首发。[原生归档](../../src/runtime/window-archive.ts)独立核对持久身份和并发变化。[回归](../../acceptance/history/archive.test.mjs)

[历史兼容](../../src/extensions/history-index.ts)依赖实验性 `thread/realtime/list` 在受验版本中附带补建索引的行为。窗口只协调尝试，资格仍由普通读取核实。[历史缺证](../../acceptance/history/gaps.test.mjs)遵循[恢复契约](../product-principles.zh.md#connectivity-and-recovery)。[宿主资格](../../src/extensions/service.ts) · [会话恢复回归](../../src/extensions/discovery.test.ts)

缺少历史边界的分叉会话可能单独返回 `coverage=unsupported`。只有[方法不存在或明确未启用实验能力](../../acceptance/history/index-scope.test.mjs)才停止当前连接上的后续补建。

[连接](../../src/extensions/desktop/connection.ts)反查同轮工具尾项并重读头部。更正须核实同一分支、终止边界、输入、轮次、账本、操作和版本，保留人工决定与回执。`schemaVersion: 2` 与 `session` 阻止旧端覆盖。降版前隔离旧端。

## 云端轮次核对

原生身份核对可能在切回原账号后才返回。[账本访问](../../src/runtime/board/authority/cloud-ledger.test.ts)绑定发起文档的本次访问。即使中途没打开看板，发现身份变化或无法确认时也撤销旧资格。切回或重新启用工作区后沿用原记录，重新核对会话。客户端报告离线时结束本次窗口访问。重连保留未确认操作，旧首发回调、迟到的确认和旧编辑资格都不能沿用。单条核对连续失败时，只延后本次访问内同一阶段和版本的再次尝试，主动刷新可跳过等待。本地编辑和原生归档核对活动身份。归档依赖目标、权限和原选择，执行凭据只影响依赖它的管理功能。两种核对都按发起顺序比较，迟到的结果不能撤销较新的凭据，也不能恢复已经失效的凭据。[回执归属](../../src/runtime/board/authority/cloud-record-evidence.ts) · [云端回归](../../src/runtime/board/authority/cloud-client-board.test.ts)

[窗口运行时](../../src/runtime/preload.ts)收到离线事件就结束目录访问。若等旧页返回才检查在线标志，短暂断线后可能已经重连。翻页期间某条会话收到较新的原生回执时，只替换对应摘要，其他会话继续核对。
