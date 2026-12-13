# 看板记录与恢复

[English](recovery.md) | 中文

## 写入的竞争范围

<a id="ledger-writes"></a>

草稿、排序和恢复都可能提交整份账号账本。共用队列在操作开始时读取最新账本，账号访问结束时撤销原来排队的操作。已经发出的写入若在回到原账号后完成，看板为当前访问重新读取权威账本。同一安装内，账号账本和项目日志分别持锁提交，任务台账的版本由目标主机裁定。[队列取舍](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.zh.md) · [账本竞争](../../acceptance/shared-ledger.test.mjs) · [项目竞争](../../acceptance/shared-session-records.test.mjs)

Codex 会话由[账号和用户](../../src/extensions/desktop/identity.ts)、宿主账本和会话 UUID 确定。保留原路由和原表单含 `sectionVersion` 才能复用[操作 ID](../../src/extensions/session-authority/task-store.ts)。[重放](../../acceptance/local-host-commits.test.mjs)核对下一版的账本、操作和决定内容，返回最新状态。冲突须重新确认。过期表单不能再发布。SSH 卡片[归并到本机](../../acceptance/cross-route-authority.zh.md)后，原请求只能核对已提交的结果。

## 归档与核对

原生回执丢失时，写入可能已生效。归档先保存意图，再调用原生宿主，重开后对未确认的操作只查目标目录。认领绑定的是一次归档尝试。会话恢复后同一输入仍可再次归档，旧操作 ID 只核对它原先的结果。结果由宿主读回。[归档回归](../../src/extensions/archive.test.ts) · [同输入重新归档](../../src/extensions/discovery.test.ts)

归档发出时沿用原连接和账号访问。普通账本访问须核对当前账号。明确失败由账本在锁内核对原登记后结清，结果不明时等待读回。回执保留位置和输入。[账号与登记回归](../../src/installer/official/cloud-board.test.ts)

进程持有一条云端会话的待核对写入时，其他会话可继续操作。发出请求的进程退出后可通过原生读回恢复意图。宿主将 App 确认结果合并进工作区目录后才结清。[云端恢复回归](../../src/installer/official/cloud-board.test.ts) · [跨进程写入](../../src/runtime/board/authority/cloud-write-journal.test.ts)

## 恢复与验证

原生取消归档与恢复看板位置分属两次提交。发送前先登记目标位置和本次尝试，再核对原账号访问与归档目录。确定未发出或明确被拒绝时，只清除本次登记。结果不明时须读回活动目录才能继续落位，旧版登记也能通过读回恢复。[恢复回归](../../src/extensions/discovery.test.ts)

## 宿主会话恢复

同一宿主上，账本目录可读与单条任务可读是两个独立的确认边界。账本身份和版本目录核实后，各会话先核对自己的记录，再读取轮次并独立发布。重试等待只适用于原连接、同一记录版本和未变化的原生状态。重启或重连时，每条会话都要在当前连接读取轮次。成功读到空列表可以沿用历史规则，尚未读取、读取失败或轮次与目录矛盾时，不能仅凭空闲状态归列。新执行阶段还要与权威记录一致。原生轮次身份和顺序能够确认终止时，即使缺少终止时间或中断归因，也恢复已阻塞会话的管理资格。只有当前执行事实无法可靠核实，才保留上次确认的摘要并暂停该会话的管理端口。故障记录绑定账本和版本，避免持续重读同一坏版本。手动刷新、新版本或新的连接代次可以重新核对。查看方式见[恢复产品契约](../product-principles.zh.md#connectivity-and-recovery)。[宿主资格](../../src/extensions/service.ts) · [会话恢复回归](../../src/extensions/discovery.test.ts)

[连接](../../src/extensions/desktop/connection.ts)按当前线程反查时间线，允许同轮工具尾项。分页后重读头部，没有正向边界时暂停更正。旧中断只在同一输入、同一轮被当前分支证实已完成时才可纠正，保留人工决定。含执行事实的新版本使用 `schemaVersion: 2` 和 `session`，旧写端无法解析成可覆盖的旧记录。降版前隔离旧端，保留全部版本。

## 云端轮次核对

原生身份核对可能在切回原账号后才返回。[账本访问](../../src/runtime/board/authority/cloud-ledger.test.ts)绑定发起文档的本次访问。即使中途没打开看板，发现身份变化或无法确认时也撤销旧资格。切回或重新启用工作区后沿用原记录，重新核对会话。客户端报告离线时结束本次窗口访问。重连保留未确认操作，旧首发回调、迟到的确认和旧编辑资格都不能沿用。单条核对连续失败时，只延后本次访问内同一阶段和版本的再次尝试，主动刷新可跳过等待。本地编辑核对活动身份，原生归档另核当前终态。缺详情只撤销相关资格。两种核对都按发起顺序比较，迟到的结果不能撤销较新的凭据，也不能恢复已经失效的凭据。[回执归属](../../src/runtime/board/authority/cloud-record-evidence.ts) · [云端回归](../../src/runtime/board/authority/cloud-client-board.test.ts)

[窗口运行时](../../src/runtime/preload.ts)收到离线事件就结束目录访问。若等旧页返回才检查在线标志，短暂断线后可能已经重连。翻页期间某条会话收到较新的原生回执时，只替换对应摘要，其他会话继续核对。
