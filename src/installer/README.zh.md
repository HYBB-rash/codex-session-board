# 安装器恢复

[English](README.md) | 中文

## 恢复应用副本

[安装 CLI](../bin/codex-enhancer.ts) 使用 `install` 安装官方窗口启动器，用 `install --copy` 安装独立副本，用 `--in-place` 选择 Fedora 原地安装。见[部署指南](../../README.md)。

[启动补丁](startup-archive.ts)只添加加载器。旧加载器或已退役的渲染补丁即使已有启动标记，仍需从核实过的原件重建。构建未知、归档变化、备份缺失或签名不符时停止替换。替换失败后恢复先前的归档、加载器链接和凭证。卸载核对目标和备份。[安装](install.ts) · [卸载](restore.ts) · [失败与重试](install.test.ts)

[Linux 托管副本](../../scripts/install-copy.sh)先在[发行库](release/store.ts)暂存新版安装器，再由新版执行升级。若交换目录时中断，重跑脚本只有在文件与已选版本逐项相符时才会补交清单。两个版本均不匹配时停止升级。

macOS 新建或复用官方应用包备份前先核对原版签名。[应用包事务](mac/copy.ts)恢复时核对签名和 ASAR。旧式签名备份和恢复使用相同的相对路径和指纹顺序。[plist 操作](mac/plist.ts) · [签名测试](mac/copy-signature.test.ts)

## 恢复 Fedora 原地安装

RPM 和安装器都能替换同一个归档，`withRpmLock` 用锁协调。进程可能在重命名前或重命名后中断，凭证在提交前保留两份可接受的补丁证明。恢复中断的暂存时，先核对 RPM 归属、可执行文件和渲染器指纹，再从原件重建。卸载恢复已验证的原件，或保留已核实的新版 RPM。内容未知时停止替换并保留恢复材料。[安装](in-place/index.ts) · [归档事务](in-place/archive.ts) · [中断测试](in-place/archive.test.ts)

[安装路径](paths.ts)将系统发行库和个人数据分开。个人状态使用绝对路径 `XDG_STATE_HOME`，默认 `~/.local/state`。退役归档存放在这两个目录之外。[清理保护](protected-data.ts)发现可辨识的封存回执、旧关联或用户工作树时会拒绝删除。[回归](protected-data.test.ts)

## 切换看板运行时

每个版本以 `release.json` 的 SHA-256 标识。激活与回退在发行库锁内复核清单和文件。新版安装器拒绝启动会话管理收敛前的旧包。保留旧文件供核对，并隔离旧写入端。`active.json` 选择下次启动的运行时，`runningVersion` 表示已加载版本。[版本选择](release/store.ts) · [校验](release/manifest.ts) · [回归](release/store.test.ts)

<a id="package-origin"></a>

[打包](release/package.ts)拒绝残留的退役组件。其他陈旧文件仍可能通过随包生成的清单校验。核对来源应与同一提交的干净构建逐文件比较。[构建清理](../../scripts/emit-node.mjs) · [逐文件补验](../../acceptance/architecture-receipt-20261202.zh.md#干净构建补验)

## 连接官方窗口

[启动器](official/launch.ts)复用窗口前先检查进程身份。Windows 另需验证回环端口独占归属。握手失败时释放未决调用和未交付的套接字。[握手](official/attach.ts) · [回归](official/launch.test.ts) · [Windows 归属](official/windows.test.ts)

[Mac 会话写入冲突气泡](official/session-notices.ts)保留原生重试和分支会话操作。[装配](official/notice-loader.ts)按渲染器摘要选择启动入口和原函数，并按该摘要验证重载回执，检测到草稿内容或已选文件时跳过重载。输入、附件和提交仍由官方客户端控制。

## 验证边界

临时归档验证中断和重试。macOS 签名及 Windows 端口归属需分别在对应平台核实。[宿主验收](../../acceptance/README.md) · [发布证据门槛](../../acceptance/release-gate.md)
