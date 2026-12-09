# Agent Note: 复用桌面窗口已有连接

Status: implemented

[English](2026-11-22-reuse-desktop-connections.md) | 中文

## 问题

看板要管理桌面已连接主机上的会话。自行发现后台并建立 SSH 连接，需要重新实现桌面的账号、连接和原生分区映射。

## 决策

看板经当前窗口的桌面连接执行实时会话操作。当前窗口、宿主和连接的责任边界见[桌面请求契约](../../../../docs/subsystems/desktop-requests.zh.md)。

## 考虑过的方案

旧插件自行发现后台，并管理 SSH 连接和探针的生命周期。沿用这套方案会重复连接管理和分区解析。Fedora 测试副本的页面探针曾直接用窗口已有连接读回本机和 MacBook Pro 会话。后续写入证据见[原生移卡检查点](../../../../acceptance/session-board-native-checkpoint.md)。

## 后果

宿主断开时，实时操作依赖桌面恢复连接。旧缓存仍可显示是相对[恢复产品契约](../../../../docs/product-principles.zh.md#connectivity-and-recovery)的实现缺口。桌面桥接发生变化时，要用实际窗口验收本机和远程主机。
