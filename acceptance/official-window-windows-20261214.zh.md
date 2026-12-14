# Windows 11 x64 官方窗口现场验收

2026-12-14，产品代码 `f49644b0`，1.0.74。**阻塞。没有可使用的已授权原生 Windows 11 x64 登录桌面、实际部署包和升级对。** 不以 Linux、WSL、SSH Linux、Windows Server CI 或离线包代替原机签收。完整 Session 管理未获放行。

## 当前证据

|项目|已做|仍缺|
|---|---|---|
|官方安装|只读检查现有 MSIX 的注册元数据、架构和文件摘要。基线 `26.1120.6357.0`，包族 `OpenAI.Codex_2p2nqsd0c76g0`，应用 ID `App`，外部 SHA-256 见[冻结记录](official-window-baseline-20261214.zh.md)。[构建校验](../src/installer/official/windows-host.ts)要求唯一正常的 Store 主包、指定发布者、x64、WindowsApps 真实路径及五项摘要。|安装后的签名状态和摘要。别名只登记，不执行用户可替换文件。须证明[系统激活](../src/installer/official/windows-activation.ts)能传递两个参数且返回同一新建包进程。|
|归属|[进程和端口适配](../src/installer/official/windows.ts)核对 PID、创建时间、SID、交互 Session、映像、注册和调试参数。检查监听总数和已连接的 IPv4 两端。夹具覆盖错误 SID、换主、额外 IPv6、未知包。|真实用户的 CIM、TCP、WindowsApps 及别名行为和时延，未知更新拒绝与重新适配。|
|侧栏|历史样本有页面但未挂载。当前[读回断言](../src/installer/official/launch.test.ts)要求实际运行时及其组件，验证桥接和同一账号。|真实完整注入、登录、原生任务、UI、窗口重建及无副作用读回。|
|账本|[路径](../src/extensions/desktop/host-path.ts)区分 POSIX、盘符和 UNC。写入只尝试核实过的本机固定 NTFS。[Windows 发布](../src/extensions/session-authority/windows-ledger.ts)校验同一资料、私有 ACL、SID、目录与身份、临时字节摘要、排他发布及读回。能力失败拒写，回执丢失不重放。|真实沙箱允许的原生命令与文件接口、NTFS 持久性、双进程、崩溃恢复。网络盘、UNC 账本、无法核验 ACL 和远程 Windows 账本暂不支持。|
|分发和退出|[快捷方式](../src/installer/official/launcher.ts)只创建自己的 `.lnk`，不使用旧 `.ps1`，已有自定义文件保留。控制器经 IPC 接收启动实例并按代次退出。|真实快捷方式、更新后位置、注销清理与原生退出。无 Authenticode 发行包。Windows 暂不开启网页兼容转发。|

## 原生复验清单

使用专用普通用户和原装 Store 安装，保留基线注册、快捷方式摘要、登录 Session 与实测时间。现场运行以下 PowerShell 命令。不要导出完整命令行、账号或明文 SID。

```powershell
Get-AppxPackage -Name OpenAI.Codex | Select-Object PackageFullName,Architecture,SignatureKind,Status,InstallLocation
node dist/bin/codex-enhancer.js detect
node --test "dist/installer/official/windows*.test.js" dist/installer/official/launcher.test.js dist/installer/official/control.test.js dist/installer/official/socket.test.js
node --test "dist/extensions/session-authority/windows-ledger*.test.js" dist/extensions/desktop/host-path.test.js
```

[CI](../.github/workflows/windows-launch.yml)只做原生能力回归，本轮未执行远端 CI。实机必须再通过[共同现场序列](official-window-phase1-20261214.zh.md#共同现场序列)。使用两个独立进程提交相同业务键及版本、不同内容，只有一个成功。让另一方重读胜者的身份和内容，复查暂存后换资料、ACL 漂移、断电和丢回执。不得通过提权、改变 PowerShell 策略或关闭官方沙箱取得通过。Windows 卸载和历史恢复还需在不同 SID 下实测保护权限，保留用户改写的 `.lnk` 和旧脚本。
