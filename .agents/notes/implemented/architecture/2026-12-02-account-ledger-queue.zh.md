# Agent Note: 看板账本由同一写入队列更新

Status: implemented

[English](2026-12-02-account-ledger-queue.md) | 中文

## 问题

用户可能在新建草稿期间修改列排序。两个操作都发布整份账号账本，即使各自的版本检查通过，仍可能覆盖对方刚写的内容。

## 决策

每个看板服务保留一条队列，把同一个账本写入入口交给各业务。[恢复契约](../../../../docs/subsystems/recovery.zh.md#ledger-writes)链接到实现与检查。

## 考虑过的方案

分别给草稿、排序和归档分配队列，会允许同时变换同一份账本。暂停草稿首次写入的[交错回归](../../../../src/extensions/project-assignment.test.ts)能检出覆盖。让所有写入都经归档也能串行，但修改草稿或排序的维护者仍需了解归档流程。

## 后果

新增写整份账本的操作时，复用服务已有的写入入口。本队列只约束一个服务，多个写入进程还须在[账本文件](../../../../docs/subsystems/recovery.zh.md#ledger-writes)处仲裁。跨设备的宿主台账保留各自的发布及争用规则。
