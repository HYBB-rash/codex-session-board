# 安装器恢复

[English](README.md) | 中文

## 恢复应用副本

[安装 CLI](../bin/codex-enhancer.ts) 默认把 `install` 和 `uninstall` 交给副本安装器，指定 `--in-place` 时进入 Fedora 原地安装器。用户命令和支持的构建见[部署指南](../../README.md)。

失败后应恢复到本次操作前的副本。首次安装失败时恢复原始归档。已有补丁升级失败时，恢复之前的补丁归档、加载器链接和安装凭证，让旧安装继续可用。卸载前先核对备份摘要和当前目标，未知目标可能来自其他更新。macOS 还要核对签名应用包，因为单独恢复 ASAR 无法恢复原应用签名。[安装与恢复](install.ts) · [卸载](restore.ts) · [应用包恢复](mac/copy.ts) · [失败与重试测试](install.test.ts) · [macOS 签名测试](mac/copy-signature.test.ts)

## 恢复 Fedora 原地安装

[安装路径](paths.ts)在事务恢复前解析系统发行库根目录及绝对路径 `XDG_STATE_HOME`，用户状态默认使用 `~/.local/state`。 [路径回归](paths.test.ts)

RPM 和安装器都能替换启动归档，`withRpmLock` 用锁协调两者。凭证记录事务阶段，`archivePosition` 将当前文件及其元数据与已登记的证明比对。进程可能在重命名前或重命名后中断。更新原生补丁时，在新归档提交前保留两份可接受的补丁证明。卸载时，当前归档仍匹配已登记补丁就恢复经过核验的原件。若 RPM 已经换入可确认的原版归档就保留该归档。归档来源不明则停止并保留恢复材料。[安装与卸载](in-place/index.ts) · [归档事务](in-place/archive.ts) · [中断与 RPM 替换测试](in-place/archive.test.ts)

凭证查询、发行版锁及首次启动清理向[共用系统错误处理函数](system-files.ts)传入各自可处理的错误码。ASAR 复制和文件校验共用分块读取。

## 切换看板运行时

发行库存放的每个版本由 `release.json` 的 SHA-256 摘要标识。校验器按清单核对 `dist/` 文件，复用已暂存版本时也要核对。Fedora 原地安装还要求发行版支持加载器协议。激活和回退在同一把锁内核验目标，再发布 `active.json` 里的 `current` 和 `previous`。这两个字段选择下一次启动的运行时，`runningVersion` 则报告桌面已加载的版本。回归 `release identity is rechecked before reusing an already staged release` 覆盖已有目标目录中的清单被更改。[版本选择](release/store.ts) · [发行版校验](release/manifest.ts) · [发行库测试](release/store.test.ts)

<a id="package-origin"></a>

`verifyRelease` 证明归档内容与随包清单一致。若[打包](release/package.ts)从已有 `dist` 读取，残留文件也能进入清单并通过校验。要证明文件来自指定提交，应与该提交在空产物目录生成的文件集合和内容比对。`emit-node.mjs` 的陈旧 JS 清理跳过 `ui`，历史包中确实出现过五个多余文件。[构建清理](../../scripts/emit-node.mjs) · [逐文件补验](../../acceptance/architecture-receipt-20261202.zh.md#干净构建补验)

## 连接官方窗口

`official start` 启动或复用已登记的进程，将看板连接到 Codex 应用页面。CDP 握手在交付连接前负责回环 WebSocket。出错或超时时，握手关闭未交付的套接字。无论成功与否，握手都会释放自己的监听器。成功后由连接接管套接字，在关闭时取消待完成的调用。回归 `handshake cleanup releases listeners and closes only undelivered sockets` 验证这次交接。Windows 接入还核对进程身份和 IPv4 回环监听端口的独占归属。[启动与页面选择](official/launch.ts) · [握手实现](official/attach.ts) · [握手回归](official/launch.test.ts) · [Windows 归属测试](official/windows.test.ts)

`official check` 和 `official status` 的看板检查都会在检查结束时关闭连接，检查失败也会关闭。

## 验证边界

归档夹具在临时文件上验证中断和重试。Fedora RPM 冒烟测试还会启动隔离安装的窗口并核对本机会话扫描。发布时要确认 macOS 副本恢复，需要在真机上读回应用签名。真实监听者测试需要 Windows。各候选版本和平台所需证据见[宿主验收说明](../../acceptance/README.md)和[发布证据门槛](../../acceptance/release-gate.md)。
