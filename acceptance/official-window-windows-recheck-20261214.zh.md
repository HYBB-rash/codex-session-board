# Windows 11 x64 官方窗口复验

2026 年 12 月 14 日 21:29–21:34（UTC+8）。**P1 阻塞，本次增强启动失败。** 在隔离的 Windows 11 登录桌面验证了原生进程、连接和 NTFS。页面已经加载，仍未获得工作区、侧栏或账号。完整 Session 管理不能开放。

|身份|本次记录|
|---|---|
|[统一候选](official-window-convergence-20261214.zh.md)|1.1.15，`504d6b7b0d4b2e818e38e734b6e8d9efe18c648a`，运行文件 `e326b75d3c2e1990f50d93128db108f395b5f59747b3dcdec700605e1da71d5b`|
|归档 SHA-256|`26b5f5626f2db4cd6b8d36a665f834ee241cef4862b59e3c6d0baf8e0e79b03d`|
|环境|KVM 私有差异盘，无网卡，Windows 11 x64 10.0.26100，普通交互用户，非管理员，Node 24.23.0。没有把来宾当作实体机签收。|
|原装 MSIX|`OpenAI.Codex_26.1120.6357.0_x64__2p2nqsd0c76g0`，`SignatureKind=Store`，`Status=Ok`。构建指纹 `cced6e14f3c378ee87edd6dd946e6e88f228a6875bc65168ddce36c0b4fd8c52`。|
|证据时间|以宿主接收的 `observedAt` 为准。来宾时钟约快 8 小时，原值与偏移保留，出生时间只在同一来宾内比对。未更改系统时钟。|

## 四次独立采集

每次均从只读介质在新的临时目录重算 343 个运行文件，核对注册包、五个固定宿主文件、别名、默认资料与当前桌面。逐段摘要和事件见[机器记录](../docs/research/official-window-evidence-1.1.15-20261214.json)的 `windows.records`、`windows.events`。实测响应与人工观察分开保留。

|阶段|结果与边界|
|---|---|
|`verify`|28 项通过 26，跳过 2 项 Mac 专项。额外用普通测试进程建立 IPv4 通配、IPv6 回环、IPv6 通配及同端口双栈，均被看到并拒绝。绑定测试在无网卡来宾中完成，取消了防火墙放行请求。|
|`stock`|通过 `AppsFolder` 注册入口激活。Shell 返回 1，随后实际核对唯一进程和窗口、映像、当前用户及登录会话，默认资料且无调试参数。增强启动拒绝接管，原 PID、创建时间、映像和命令行未变。该操作不证明物理点击某枚快捷方式。|
|`enhanced`|受控启动后唯一官方进程与回执一致，参数完整，监听仅 `127.0.0.1`，实际连接双端与主文档匹配。再次只读探测 `current=true`、`paired=true`、`ready=complete`、`bridge=true`、`workspace=false`。`start` 退出 1，`service=false`、`mounted=false`。`official check` 退出 1，`signedIn=null` 表示未知。|
|`exit`|撤销来宾测试信任，正常退出本轮窗口。主进程为 0、原端口监听为 0，端口记录仍指向原值。文件存在不能授权重新连接。来宾随后正常关机，本次私有差异盘和临时介质已释放，保留原测试盘。|

原版与增强窗口都目视出现账号加载失败及 Retry，没有验证登录成功。[工作区定位](../src/extensions/desktop/world.ts)从 `[data-app-shell-workspace]` 寻找 `AppScope`，先获得业务上下文才能读账号。只读采样时该节点不存在。主文档和 `electronBridge` 存在不证明管理能力可用。启动返回时还没有控制器日志。21:34:29 复查本轮四个临时目录的运行文件及唯一启动回执，确认[本次控制器](../src/installer/official/board.ts)第 426 行的挂载超时，`timeout=true`、`injected=false`。`windows.afterExitLog` 未匹配到 1.1.13 的上下文异常。工作区与超时证据来自不同时刻，无法断言缺少该节点或断网是唯一根因。保留原版，不伪造账号或跳过业务核验。

## 修复与能力边界

- [注册与指纹](../src/installer/official/windows-host.ts)修正 Windows PowerShell 兼容性，按 Store 注册安装位置解析 `app/ChatGPT.exe`。别名存在，只作观察。默认资料是本构建的 `%APPDATA%\Codex\web\Codex`。[激活](../src/installer/official/windows-activation.ts)按注册 ID 启动并核对返回进程包名、创建时间和登录会话。[后续核对](../src/installer/official/windows.ts)检查 SID、映像、精确参数及同端口全部 TCP 状态。无已建立连接时也必须读到监听。未知、侧载或重定向构建拒绝有自动反例，未使用另一真实宿主版本验证。
- [路径解析](../src/extensions/desktop/host-path.ts)支持盘符、UNC 及 Unicode 路径。UNC 为解析测试，未访问远端共享。[账本](../src/extensions/session-authority/windows-ledger.ts)仅允许本机固定 NTFS、受保护目录、已验证所有者与身份。拒绝继承、重解析点、旧账本及身份改变。使用文件独占、`Flush(true)`、摘要、同目录无覆盖发布及读回。不同内容返回冲突，同内容重复请求复核既有修订。
- [原生竞争回归](../src/extensions/session-authority/windows-ledger-native.test.ts)用两个独立进程竞争同一版本，只有一个提交，双方均读回胜者。模拟提交后失去回执的写端退出，重开后确认修订，拒绝异内容覆盖，同内容重试未增加版本。实际 Windows PowerShell 与 NTFS 已执行，官方命令及文件传输由测试适配器提供。未测官方登录会话内真实业务提交、目录元数据物理断电持久性或两个真实窗口争写。
- [快捷方式](../src/installer/official/windows-shortcut.ts)按路径、安装目录、文件标识、出生时间和摘要登记。临时目录的真实 `.lnk` 创建、复用、更新、移除及自定义保护通过。发现无回执、重名、用户改写或并发换主时保留原件和冲突材料。尚未在真实用户桌面验证重定向、跨版本更新及移除。

## 复验与解阻

使用本次候选实际解出的 `dist`，在专用普通 Windows 11 桌面以受信的 Node 24 x64 运行。下列测试包含 Windows 原生用例及夹具，不会替代原版启动和业务签收。

```powershell
node --test --test-reporter=tap "dist/installer/official/windows*.test.js" "dist/installer/official/socket.test.js" "dist/installer/official/launcher.test.js" "dist/installer/official/control.test.js" "dist/installer/official/document.test.js" "dist/extensions/session-authority/windows-ledger*.test.js" "dist/extensions/desktop/host-path.test.js"
```

主项目本地证据目录 `windows/` 内提供 `prepare-windows-media.py`、`windows-field.cjs`、`index-windows.py` 和四段原始回执。仅供指定的隔离环境。复核索引时传入原候选清单和上述完整提交。脚本核对绑定与采集完整性，不能把 `done` 当成窗口成功。

仍需获准登录的实体 Windows 11 x64 普通用户，在可信本地环境按原版与增强入口对照，先确认官方账号与工作区加载，再验侧栏、业务桥、默认资料、Session 读写、跨窗口隔离、导航、控制器异常撤权和重连。补齐物理断电及 Store N→N+1 实验，重新识别 WindowsApps 路径、未知构建拒绝、适配后重挂和真实快捷方式生命周期。没有这些证据就保持未签收。
