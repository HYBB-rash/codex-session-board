# 安装器恢复

[English](README.md) | 中文

## 恢复应用副本

[安装 CLI](../bin/codex-enhancer.ts) 用 `install` 安装增强启动入口，用 `install --copy` 安装独立副本。`uninstall` 恢复独立副本，指定 `--in-place` 进入 Fedora 原地安装器。副本安装器生成和读取回执时使用同一组元数据字段。用户命令和支持的构建见[部署指南](../../README.md)。

首次安装失败时恢复原始归档。同版本归档发生变化时，另存以摘要命名的备份。已有补丁升级失败时，恢复之前的补丁归档、加载器链接和安装凭证。补丁升级和卸载共用备份摘要核对，卸载在替换前复核当前目标。macOS 新建或复用官方应用包备份时均核对源签名。旧式签名备份和恢复共用相对路径和指纹顺序。副本设置和完整性更新共用 [plist 操作](mac/plist.ts)，恢复时核对 ASAR 和应用包签名。[安装与恢复](install.ts) · [卸载](restore.ts) · [应用包恢复](mac/copy.ts) · [失败与重试测试](install.test.ts) · [macOS 签名测试](mac/copy-signature.test.ts)

## 恢复 Fedora 原地安装

[安装路径](paths.ts)在事务恢复前解析系统发行库根目录及绝对路径 `XDG_STATE_HOME`，用户状态默认使用 `~/.local/state`。 [路径回归](paths.test.ts)

RPM 和安装器都能替换启动归档，`withRpmLock` 用锁协调两者。凭证记录事务阶段，`archivePosition` 将当前文件及其元数据与已登记的证明比对。进程可能在重命名前或重命名后中断。更新原生补丁时，在新归档提交前保留两份可接受的补丁证明。卸载时，当前归档仍匹配已登记补丁就恢复经过核验的原件。若 RPM 已经换入可确认的原版归档就保留该归档。归档来源不明则停止并保留恢复材料。[安装与卸载](in-place/index.ts) · [归档事务](in-place/archive.ts) · [中断与 RPM 替换测试](in-place/archive.test.ts)

凭证查询、发行版锁及首次启动清理共用[系统错误处理](system-files.ts)。Fedora 副本和原地安装共用进程扫描。副本忽略自己的监视进程，原地安装核对受保护的可执行文件。ASAR 复制和文件校验共用分块读取。

## 切换看板运行时

发行库存放的每个版本由 `release.json` 的 SHA-256 摘要标识。校验器按清单核对 `dist/` 文件，复用已暂存版本时也要核对。Fedora 原地安装要求加载器协议，官方窗口要求用户级启动器。激活会暂存目标版本或核对已有副本，回退会核对上一个版本。两者持锁发布 `current` 和 `previous`。`active.json` 选择下次启动的运行时，`runningVersion` 报告已加载的版本。回归 `release identity is rechecked before reusing an already staged release` 覆盖已有目标目录中的清单被更改。[版本选择](release/store.ts) · [发行版校验](release/manifest.ts) · [发行库测试](release/store.test.ts)

<a id="package-origin"></a>

`verifyRelease` 证明归档内容与随包清单一致。若[打包](release/package.ts)从已有 `dist` 读取，残留文件也能进入清单并通过校验。要证明文件来自指定提交，应与该提交在空产物目录生成的文件集合和内容比对。`emit-node.mjs` 的陈旧 JS 清理跳过 `ui`，历史包中确实出现过五个多余文件。[构建清理](../../scripts/emit-node.mjs) · [逐文件补验](../../acceptance/architecture-receipt-20261202.zh.md#干净构建补验)

## 连接官方窗口

`official start` 连接新启动或已登记的 Codex 进程。Mac 副本检查和启动器分别核对应用包路径前缀和可执行文件路径。回执校验 JSON、PID 和启动时间。CDP 清理握手监听器、未交付的套接字和待完成的调用。Windows 核对进程身份与 IPv4 回环端口的独占归属。[启动与回执](official/launch.ts) · [握手实现](official/attach.ts) · [握手回归](official/launch.test.ts) · [Windows 归属测试](official/windows.test.ts)

`official check` 和 `official status` 的看板检查都会在检查结束时关闭连接，检查失败也会关闭。

已适配的 Mac 渲染器通过原生气泡显示会话写入冲突，并沿用原有的重试和分支会话操作。新的恢复提示会替换同一会话先前的气泡，切走会话后关闭。提示补丁独立于 TODO 编辑器就绪时机。 [会话气泡补丁](official/session-notices.ts)

[原生 TODO 适配器](todo-native.ts)共用 Composer 行为，按构建核对启动和渲染归档指纹。见[绑定证据及重建命令](../../acceptance/composer-build-analysis-20261208.zh.md)。

## 验证边界

临时归档夹具验证中断和重试。Fedora RPM 冒烟测试在隔离窗口核对本机会话读取。macOS 副本恢复需要在真机上读回签名。监听端口归属需要 Windows。[宿主验收](../../acceptance/README.md) · [发布证据门槛](../../acceptance/release-gate.md)
