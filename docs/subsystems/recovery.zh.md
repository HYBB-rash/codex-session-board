# 看板记录与恢复

[English](recovery.md) | 中文

## 写入的竞争范围

<a id="ledger-writes"></a>

同一账号的草稿、排序和恢复都可能提交整份账本。进程内共用队列防止这些操作用各自的旧快照互相覆盖，多个进程仍需在同一个文件边界内核对和替换。不同账号也共用该文件。独立安装写同一个主机的任务台账时，应由目标主机裁定谁取得版本。[队列取舍](../../.agents/notes/implemented/architecture/2026-12-02-account-ledger-queue.zh.md) · [多进程反例](../../acceptance/shared-ledger.test.mjs) · [主机任务台账](../../src/extensions/task-store.ts)

## 归档与核对

原生写入可能已生效，此时回执丢失与明确拒绝需要不同的恢复动作。归档先保存意图，再调用原生宿主，重开后对未确认的操作只查目标目录。认领绑定的是一次归档尝试。会话恢复后同一输入仍可再次归档，旧操作 ID 只核对它原先的结果。缓存用于展示，不能替代本轮宿主确认。[归档回归](../../src/extensions/archive.test.ts) · [同输入重新归档](../../src/extensions/discovery.test.ts)

## 恢复与验证

原生取消归档与恢复看板位置分属两次提交。先保存目标位置和发送边界，重开后才能从活动目录确认原生恢复，再补做落位。明确拒绝允许重试，结果不明时保留待核对意图，避免重复原生写入。[恢复回归](../../src/extensions/discovery.test.ts)
