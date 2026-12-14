# macOS Apple Silicon 官方窗口现场验收

2026-12-14，产品代码 `f49644b0`，1.0.74。**阻塞。真实机器的 TCP 监听者核验失败，禁止在这个环境开启调试。** 使用已安排的 MacBook 远程命令会话，非本地图形会话操作。没有接管、退出或重启用户正在使用的桌面。

## 现场记录

|检查|结果|适用范围|
|---|---|---|
|系统与原件|通过|macOS 27.2.1、arm64、Homebrew Node v24.21.0。`/Applications/ChatGPT.app`，`com.openai.codex`，Team `2DC432GLL2`，构建 `26.1209.41427`。严格验签、ARM64、[登记的 CDHash 和双归档摘要](../src/installer/official/mac-host.ts)匹配。主程序已有一个运行实例。|
|增强入口|局部通过|在真实 Mac 临时目录创建、重复读取并严格验证自己的 ad hoc 签名启动器。指向现有目录的同名链接被拒。没有写入用户 Applications 或官方应用。未验证 Finder 点击、系统授权、Developer ID、公证或 Gatekeeper。|
|监听与连接|失败|用 Node 创建普通 IPv4 回环测试监听。`lsof` 能列出本次测试监听及建立的两个方向。Node 子进程的 `netstat -an -p tcp` 返回码 0、输出 0 字节。改用 `-anW -p tcp` 并复查 `-anW` 全表仍缺 TCP 行。同机 SSH shell 直接运行一次 `netstat -an -p tcp` 得到 114 行。差异原因未证实，不能推断所有本地 GUI 会话都一样。|
|失败保护|实机已拒绝|[网络预检](../src/installer/official/mac-process.ts)在启动带参数的官方进程前检查自有监听，现场独立调用返回「无法核实系统 TCP 监听表，未开启调试。请从官方图标启动。」复查官方严格验签通过。[启动](../src/installer/official/launch.ts)拒绝已有普通进程。旧 PID、参数丢失、额外资料、无监听表、IPv6 混入和错误映射均不能作为成功。|
|专项回归|39 项中 37 通过、1 失败、1 跳过|失败为 `macOS reports actual loopback listener and connected peer ownership`，在独立监听断言处失败。跳过 Windows 快捷方式。其余包含模拟宿主和真实本机系统能力，不能累计成官方窗口签收。|

复测只统计行数和是否看见自建监听。SSH shell 继承环境与最小环境下的 `netstat -anW -p tcp` 均有 122 行 TCP 数据。Node 采用这两种环境、同步或异步子进程、不同标准输入及普通管道汇总时均未读到 TCP 行，子进程退出码均为 0。按地址族分别查询也未看见自建监听。不能从这些对照推定具体的操作系统权限原因。

## 复验

将同一提交仅包含 Enhancer 的 `dist/` 放入 Mac 独立临时目录。使用用户态 Node，无需改任何系统安全设置。保留真实启动上下文及命令退出码。不要把系统全表、账号、端口地址或私有路径写进提交。

```sh
uname -m
sw_vers -productVersion
node -v
node dist/bin/codex-enhancer.js detect
codesign --verify --deep --strict -R='anchor apple generic and identifier "com.openai.codex" and certificate leaf[subject.OU] = "2DC432GLL2"' /Applications/ChatGPT.app
node --test dist/installer/official/{mac-host,mac-process,mac-launch,socket,document,shim,launcher,control,debug-discovery,launch}.test.js
node -e 'require("./dist/installer/official/mac-process.js").requireMacNetworkEvidence().catch(e=>{console.error(e.message);process.exitCode=1})'
```

## 解阻条件

1. 在受控本地图形登录会话从实际增强图标验证网络可见性。保留可独立复核的 IPv4、IPv6、进程创建与映射、服务端和客户端套接字证据。证据仍不足时继续拒绝。不可仅用同用户 `lsof` 替代完整监听范围检查。
2. 在原装、已登录、默认资料和完整沙箱中运行[公共现场序列](official-window-phase1-20261214.zh.md#共同现场序列)，逐项核对侧栏、原生权限、两窗口、账号切换、批准、停止与工作树。测试参数丢失、导航和控制器异常退出。冷启动前后复查签名、原生入口与资源摘要。
3. 尚无受控原装 N+1。通过官方渠道升级后重验相同证据。在验证完成前继续使用官方图标。隔离副本和关闭沙箱的旧记录不计入签收。

独立恢复包另在同机合成目录通过演练，详见[数据交接](official-window-phase1-20261214.zh.md#历史数据交接)。未移动历史用户的签名材料。
