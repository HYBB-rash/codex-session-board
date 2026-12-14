# macOS Apple Silicon 官方窗口复验

2026 年 12 月 14 日 21:29（UTC+8）。**P1 阻塞。** 真实 Apple Silicon 上已经解决启动前无法取得交叉监听证据的问题。本次只对既有原版窗口作只读观察，另用独立测试进程验证连接。该用户默认资料已占用，没有启动第二个官方实例、接管用户窗口或执行账户操作。

|身份|本次记录|
|---|---|
|[统一候选](official-window-convergence-20261214.zh.md)|1.1.15，`504d6b7b0d4b2e818e38e734b6e8d9efe18c648a`，运行文件 `e326b75d3c2e1990f50d93128db108f395b5f59747b3dcdec700605e1da71d5b`|
|归档 SHA-256|`6ce08c4dd3a56f1f9199c0e6cdfd48b1905e6bc05a9a7abfe04763ae79ffce25`|
|执行环境|macOS 27.2.1，26B131，arm64，普通控制台用户，Node 24.21.0。`Background` 由 SSH 发起，`Aqua` 由 Launch Services 启动临时无界面探针。|
|原件|`/Applications/ChatGPT.app`，`com.openai.codex`，26.1209.41427，Team `2DC432GLL2`，CDHash `188b01c171d52d96a17b52921a8c208b680f1fb6`。通过严格深度验签及固定资源检查。|
|现场构建指纹|`0ed51e96af9ad5b3b74bc876520d6fc917e2d961bfea466e16ab1c8d0faf8a30`，含本机文件身份。另见[结构化记录](../docs/research/official-window-evidence-1.1.15-20261214.json)中 `macos`、`macosDirect` 和 `macDiagnostic`。|

## 旧查询为何成功却没有数据

[探针](live/macos-official-preflight.py)固定同一份归档，在解包后和测试后逐文件重算摘要。只给临时探针签本地 ad hoc 签名。直接查询和嵌套查询分别采集，以下为不同瞬间的表，行数允许变化。

|观察上下文|系统返回|判断|
|---|---|---|
|SSH 直接系统命令|`netstat` 有 113 行 TCP，33 个监听。独立对照连续三次均为 27 个 tcp4、5 个 tcp6、1 个 tcp46。|逐端口多重集合与 Node 启动的 `nettop` 三次完全相等，不能外推其他版本及权限。|
|后台探针内 shell / Aqua 探针内 shell|前者 0 行，后者 107 行且监听端口集合相同。|直接 SSH 与经解释器启动的后台命令有区别，图形会话本身也无法保证所有后代得到相同结果。|
|两种会话的 Node 子进程|`netstat` 退出成功，输出均为 0 字节。`sysctl` 各为 48 字节，声明数量 104、103。|补验 `-an`、`-anW` 均无记录。在嵌套环境再启动系统 Python 3.9.6 或 Homebrew Python 3.13.5，二者也均只取到 48 字节。|
|分别编译执行的 C 查询|`sysctlbyname` 各返回 48 字节，两段长度都为 24，声明数量 108、110。`proc_pidinfo` 可读自身。|结构头尾仍在，缺少中间逐套接字记录。单独换成原生查询仍然复现。|
|两个会话的 `nettop`|各可见 33 个监听，6 个 IPv6，11 个通配。生产匹配函数对现场样本分别拒绝 6/6 和 11/11，两组可能有交集。|未在用户 Mac 上人为开设通配监听。未看到的条目不能由 `lsof` 单独排除。|

直接原因已定位到 `net.inet.tcp.pcblist_n` 的返回内容。Apple 发布的 [netstat 取数代码](https://github.com/apple-oss-distributions/network_cmds/blob/main/netstat.tproj/inet.c#L237)和 [XNU 记录结构](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/netinet/in_pcblist.c#L292)解释了空正文如何导致没有 TCP 行。它们仅供理解格式，未证明该版本内核内部的过滤条件。不同调用链的可见性有差异，尚不能归因于某项 TCC 权限、签名类别或沙箱策略。没有请求额外授权、改动 SIP 或尝试关闭系统保护。

## 采用的证据和失败边界

- [Mac 启动](../src/installer/official/launch.ts)先核实唯一签名安装、默认资料和既有回执。每次新启动都先确认空闲，再用临时 `127.0.0.1` 监听及同端口 `::1` 验证可见性。探测后重查宿主指纹、路径、资料和现有进程。预检失败时不创建宿主。`504d6b7b` 修复了旧进程恰在两次检查之间退出时可能跳过预检的竞态。新增[两项反例](../src/installer/official/mac-launch.test.ts)在修复前均失败，修复后均通过。
- [应用身份](../src/installer/official/mac-host.ts)与[进程身份](../src/installer/official/mac-process.ts)要求默认 `SingletonLock` 属于当前用户、主机和 PID，进程组、用户、出生时间、参数及映像路径与 inode 一致。端口文件有时会残留。现场原版窗口 `mapped=true`、`profileLock=true`、`portFilePresent=true`，无调试、资料覆盖或关沙箱参数，`recognizedAsEnhanced=false`。
- [系统套接字采样](../src/installer/official/mac-network.ts)使用系统 `nettop(1)` 的数值 CSV 模式，要求唯一目标 PID 的 `tcp4 127.0.0.1`。出现同端口第二个监听、不同地址、未知格式或截断时拒绝。只要 `netstat` 非空就要求它一致。`lsof -F` 独立核对 UID、进程和描述符。[连接端点](../src/installer/official/connection-owner.ts)核对真实客户端端口及服务端反向元组，采样前后复核宿主，再读端口记录。
- 采用系统工具可避免发布额外特权程序。`Network.framework` 的自有连接和监听对象不足以枚举其他进程的全局所有者。当前 SDK 的 `libproc.h` 对相关进程接口有稳定性限制，逐 PID 遍历另有权限缺口和时序差。Swift 或 Objective-C 包装同一 `sysctl` 无法补齐本次 C 探针缺失的记录，还需维护多架构构建、签名与更新。当前仍有系统 CSV 兼容性及进程启动成本。预检、抽样与多源交叉验证不能证明操作系统绝不会漏行，也不能鉴别所有第三方 CDP 客户端。无可信本机环境时只使用原版。

## 复验和余项

在同一普通用户控制台，具备可用的 Node、Python 3.13 和 Xcode Command Line Tools，先从可信来源核对归档及清单。`CANDIDATE` 指向绝对物理路径。此命令不会启动或连接官方客户端。

```sh
python3 -I -B -S acceptance/live/macos-official-preflight.py "$CANDIDATE" \
  --sha256 caffa66183486bc17bfc690f656312e236c96bff796c29bbcae2a7364ae8c36e
```

每种会话各跑 6 项进程和网络用例，含夹具与真实套接字。独立服务进程、错误 PID、错误或缺失客户端端口、同端口双栈均覆盖。综合子集 47 项，46 通过、1 跳过、0 失败。另用本地证据目录的 `mac-diagnostic.py` 在同一候选下验证实际通配与 IPv6 记录，在受验仓库根目录传入清单物理路径和外部摘要两个位置参数。网络信息只输出汇总数。临时 GUI 探针未模拟真实用户点击或业务成功。

剩余硬门槛需要空闲且获准登录的真实 Apple Silicon 图形用户、原装 N 和官方 N+1。逐项记录原图标冷启动、独立增强入口、本次真实宿主的双端连接、登录与账号切换、侧栏挂载、只读账户核验、跨窗口隔离、导航和断线、控制器崩溃撤权、完整退出端口消失、更新后的重检与参数失效拒绝。当前没有完整窗口签收或分发资格。
