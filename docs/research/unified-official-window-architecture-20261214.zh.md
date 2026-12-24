# Codex Enhancer 三平台官方窗口接入调查与迁移计划

[English](unified-official-window-architecture-20261214.md) | 中文

2026 年 12 月 14 日，上海时间。供架构迁移评审使用。目标行为以[产品原则与不变量](../product-principles.zh.md)为准。本报告不改变安装方式、支持承诺或发布状态。

[现状](#inventory) · [设计](#design) · [清理与数据](#cleanup) · [证据](#evidence) · [实施计划](#plan) · [分发](#distribution) · [决策](#decisions) · [一手资料](#sources)

## 1. 执行摘要

**建议立即启动有验收条件的迁移，唯一开发方向为独立启动器接入原装官方窗口。三个平台都在正式支持范围内，目前没有足够证据批准三平台商业发布。** 现有代码已共用窗口发现、CDP 连接、桥接和页面运行时。先解决宿主身份、本机调试暴露和 Windows 数据层三个问题，再切换用户。未知构建继续允许从官方图标正常使用，增强功能停用。不得用副本、补丁、换签、降低沙箱或另建登录环境来补救。

|平台与优先目标|判断|决定下一步的证据和缺口|
|---|---|---|
|Fedora x86_64，OpenAI `chatgpt` RPM|已证明部分正式路径可用，首选迁移试点|当前机器的真实启动回执、进程和监听归属吻合。三版 RPM 有隔离双入口记录。需移除同名桌面覆盖、拆出只读检查、补真实升级与旧数据交接。|
|macOS Apple Silicon|有实现，附条件可行|隔离签名副本曾成功挂载。原装应用、默认资料、完整沙箱、权限连续性、签名分发和升级仍待实机验证。现有代码接受未经监听归属证明的端口。|
|Windows 11 x64|启动与端口可行，端到端仍阻塞|旧版断网虚拟机看到了页面，未挂载成功。原生 Windows 主机路径、账本原子提交、公开服务及发布目标均有缺口。优先验证登录后的原生本机，不能用 SSH Linux 或 WSL 代验。|

**最大风险是调试端点的权限和寿命。** 回环限制网络可达性。监听归属校验能防止启动器接错进程，不能为 Chromium 端点增加客户端鉴权。其他本机进程可能另行连接，控制器退出后端口也可能随官方进程一直存在。如果要求在任意不可信共用机器上排除所有其他本机访问，目前不能承诺。先限定可信个人设备，无法证明隔离的环境禁止启用。另一个外部前提是官方客户端是否持续接受参数及允许这种商业接入，需按构建验证，并取得发行依据。[资料 O、E](#sources)

### 1.1 调查快照与证据口径

调查基线为本工作区 `main` 的 `613638fb5d4064209d780774d775423cd3925a6d`，`package.json` 为 `1.0.22`。调查期间主线持续合入，起点为 `c52cf2f4`，按交付前的主线复核相关差异。`git ls-remote --symref origin HEAD refs/heads/main refs/heads/codex-enhance-demo` 读到默认分支为 `codex-enhance-demo`，也是本地 `main` 的跟踪分支，复核时指向 `e127e72cb3395d4c6e60c5ed51c8759de6b7bc97`。远端同名 `main` 为 `2cc4e6bb4e03d7cfabce0733a91a328004a9f3fc`（2026 年 11 月 22 日，Rust 工程，无本任务的 `src/installer`、`src/bin`）。行号以本地调查提交为准，远端同名分支不代表这套实现。

下文「实现」可从代码到达，「夹具」只证明模拟或自动断言，「现场」限定当时的宿主、版本、资料和网络，「设计」是建议，「待验」不记通过。引用如 `O/launch.ts 210–257` 对应下方源码路径与行号。既有证据与本次复核分列，所有发布条件按新候选重新签收。

<a id="inventory"></a>

## 2. 当前架构盘点

### 2.1 正式入口和实际调用

下文 `I/` 指 `src/installer/`，`O/` 指 `src/installer/official/`，`R/` 指 `src/runtime/`，`A/` 指 `acceptance/`。平台列均描述现有官方窗口路径，另列旧路由。

|入口|实际调用及边界|
|---|---|
|[package.json](../../package.json#L5) · [npm-install.mjs](../../scripts/npm-install.mjs#L3) · [install.sh](../../scripts/install.sh#L10)|`npm run install` 才经 Bash 分派。普通依赖安装不部署。源码版 Mac 构建后直调 CLI，Linux x64 临时打包、校摘要、解包后安装。已有 `release.json` 直接交 CLI。Windows 用构建后的 Node CLI，脚本没有 Windows 安装分支。|
|[codex-enhancer.ts](../../src/bin/codex-enhancer.ts#L154) 54–208、231–300|无参数 `install` → `official install-launcher`。`official launch` 只启动调试宿主，`start` 才启动看板子进程 `official serve`。`status`、`check`、`probe` 分别看服务与注入标志、窗口上下文、Chat/Work 客户端目录。`stop` 先停服务再按平台停应用。`package` 构建交付归档。|
|[Linux 分派](../../src/installer/official/linux-command.ts#L91) 28–143|`official desktop start/open-original` → 再调 CLI → `flock` → 管理动作或核验 `active.json` 后进入已选版本。`startEnhanced` 复用时聚焦。`probe` 有意从当前 CLI 读取安装回执，`serve` 在已选运行时直通。只有 Linux 注册 `official uninstall-launcher/update/rollback`，帮助来自公共路由，未完整列出。|
|[旧分派](../../src/bin/codex-enhancer.ts#L25) 25–52、237–293|`install --copy`、裸 `launch/status/uninstall/update/rollback` 仍走副本或其发行库。`--in-place` 和两个独立维护命令优先分派。`scripts/launch.sh`、`uninstall.sh` 仍构建后走副本。源码 `install-in-place.sh` 16–21 在 Mac 只安装启动器，直接 CLI 原地写入仅支持 Linux。`install-copy.sh` 限 Linux，CLI 副本另支持 Mac。|
|[兼容 CLI](../../src/bin/codex-session-board.ts#L103) · [.mcp.json](../../.mcp.json) · [插件](../../.codex-plugin/plugin.json)|`serve/stop/mcp/scan/migrate/migrate-sections/check-sections` 及主 CLI 210–229 的 `task-migration/archive-migration` 都要保留身份和确认边界。`--state-dir`、配置、`CODEX_ENHANCER_STATE_DIR`、默认根依次取值。插件仍依赖外部 `node`。这些是看板客户端和数据工具，不产生另一套 Desktop。|

### 2.2 十二项能力对照

|能力|macOS arm64|Windows 11 x64|Fedora x86_64|关键实现与缺口|
|---|---|---|---|---|
|1 检测|依次找系统、用户 Applications 下 `Codex.app` / `ChatGPT.app`，看 `app.asar`、plist。可覆盖来源。|`Get-AppxPackage OpenAI.Codex`，固定包族 `OpenAI.Codex_2p2nqsd0c76g0`、x64、别名及 `app/ChatGPT.exe`。|`/usr/lib/chatgpt`，查包名、签名字段、版本、路径、权限、启动入口及五件摘要。|[detect.ts](../../src/installer/detect.ts#L97) 78–145、205–247，[windows.ts](../../src/installer/official/windows.ts#L51) 51–66，[target.ts](../../src/installer/in-place/target.ts#L181) 181–232。裸 `detect` 不覆盖 Windows，Linux `detect` 弱于正式预检。|
|2 安装与卸载|生成 `~/Applications/Codex 看板.app`，zsh 指向 Homebrew 或当前 Node 和原 `dist`，复制图标并对启动器 ad hoc 签名。|桌面 `.lnk` → Windows PowerShell → `state/official/launch.ps1` → 当前 Node 和 CLI。两平台创建时均未完整校验宿主，均缺配套卸载。|用户 XDG 数据根 `codex-enhancer/official`，安装 `dist`、发行库和 `codex-enhancer.desktop`。还会在可管理时覆盖用户层 `chatgpt.desktop`。卸载移除受管入口、`dist` 和 releases，保留其余状态。|[launcher.ts](../../src/installer/official/launcher.ts#L37) 37–108，[linux-install.ts](../../src/installer/official/linux-install.ts#L67) 17–121。前两者移动或删除解包目录会使入口失效。|
|3 启动与复用|直接 spawn 包内主程序，`start` 再 `open -a`。旧回执可复用，`ps` 发现同路径普通进程则拒绝。无统一启动锁。|当前会话排除 `--type=`，命名互斥量内 `Start-Process` 执行 `chatgpt-desktop.exe`，有其他主进程则拒绝。锁在等待挂载前释放。|`flock` 等待至多 60 秒，启动 `codex-launcher`，设置 `CHROME_DESKTOP` 与 `--class`。核对唯一实例和 `SingletonLock`，复用已登记实例。|[launch.ts](../../src/installer/official/launch.ts#L224) 224–335，`O/windows.ts` 119–136，[linux-launch.ts](../../src/installer/official/linux-launch.ts#L57) 31–103。Linux 有链接的原版调用可转发给已有实例，不能保证同时运行独立干净窗口。|
|4 调试参数与端口|默认 `~/Library/Application Support/Codex`，轮询约 25 秒。`--data-dir` 只改查找路径，`--profile` 另传用户目录。|固定 `%APPDATA%/Codex/web/chatgpt-desktop`，约 30 秒，拒绝自定义路径和参数。|绝对 `XDG_CONFIG_HOME` 或 `~/.config` 下 `Codex`，约 20 秒。保留 RPM 显示和输入法默认行为。|三者传 `--remote-debugging-port=0`、`--remote-debugging-address=127.0.0.1`，读取 `DevToolsActivePort` 首行。`O/launch.ts` 90–109、291–307，`O/windows.ts` 127，`O/linux-launch.ts` 95–103、125–163。超时是轮询预算，单次外部调用可延长实际耗时。|
|5 进程及端口身份|复用主要看 PID 存活、应用路径、资料路径和页面。未绑定签名、进程创建时间或监听者，首次确认先查页面。|CIM 路径、PID、创建时刻和当前会话，`Get-NetTCPConnection` 唯一 IPv4 回环监听。别名返回 PID 必须与实际主进程一致。|同 UID、`/proc` 可执行路径、启动时钟、进程组、`ss` 单条监听，允许直接子进程同号 FD。|`O/launch.ts` 210–257、271–288、323–345，`O/windows.ts` 68–117，[linux-process.ts](../../src/installer/official/linux-process.ts#L42) 6–98。相同 FD 编号不能单独证明同一套接字，需补内核身份。|
|6 窗口和 IPC|CDP 连接后跳过属主复查。公开看板转发监听失败仅记日志。|连接后复核监听。窗口桥接启用，公开 HTTP 转发显式关闭。|连接后复核监听。公开转发监听失败阻断启动。|[attach.ts](../../src/installer/official/attach.ts#L116) 47–86、116–153，[board.ts](../../src/installer/official/board.ts#L401) 401–419。CDP、网页 HTTP 和官方窗口原生请求是三个不同通道。|
|7 运行时加载|共享注入前可选会话冲突提示。要求出现增强入口。|共享注入，要求侧栏入口。登录或离线壳可能超时。|共享注入，缺工作区时也可置为 ready。|`O/board.ts` 207–262、283–324。仅完成桥接不能证明全部业务就绪。|
|8 官方升级恢复|新启动重新寻址，只有提示功能按渲染器摘要匹配。更新重启丢参需用户重开。|重查 AppX 目录，路径与回执变更时不可直接沿用。无版本兼容表或升级实测。|冷启动检查精确白名单，复用分支不重跑完整 RPM 预检。替换后的 `(deleted)` 进程可发现但不能通过归属。|`O/board.ts` 335–380、423–449，`O/linux-launch.ts` 62–85，[official-rpm.ts](../../src/installer/official-rpm.ts#L15) 15–45。未跨新 PID 自动恢复。|
|9 运行时升级回退|启动器固定原 `dist`，切换发行指针不切换该入口。|固定原 `dist`，发行枚举无 Windows。|`official update/rollback` 校验目录与指针，下次启动生效。升级旧协议可能重装启动器。|[manifest.ts](../../src/installer/release/manifest.ts#L6) 5–33、107–151，[store.ts](../../src/installer/release/store.ts#L245) 245–318，`O/linux-command.ts` 44–82。没有在线签名更新链。|
|10 退出清理|`official stop` 可仅凭 PID 存活向官方进程发终止信号，超时强杀。服务身份也偏弱。|显式停止服务，`stopOfficial` 直接返回 false，应用及启动回执保留。需验证非优雅终止后的清理。|显式停止会复核归属再停官方进程。新启动挂载失败可终止刚启动的宿主。|`O/launch.ts` 353–371，`O/linux-command.ts` 52–65，`O/board.ts` 314–323、447–453、514–520。自然退出撤服务，未统一回收 `launch.json`。|
|11 数据与配置|看板状态相对构建根。没有自动导入旧独立副本资料。|相对构建根，原生配置独立。无稳定跨安装数据根或迁移器。|用户安装树 `state/session-board`。目标非空跳过，空时仅导入原地六个 JSON 和旧快照。|[paths.ts](../../src/installer/paths.ts#L18) 6–38，[linux-migration.ts](../../src/installer/official/linux-migration.ts#L8) 8–63。遗漏与冲突见第 4 节。|
|12 权限与系统操作|用户级写入，调用系统签名、通知工具。`--destination` 未排除官方包和已有目录，且会对目标递归签名。|用户桌面、COM、PowerShell、CIM 与网络查询，受策略和可见性约束。|增强入口拒绝 root，依赖 `flock/rpm/getfattr/ss` 等。旧原地使用 root、RPM 锁和 systemd 用户单元。|`O/launcher.ts` 54–107，`O/linux-command.ts` 91–100，`I/in-place/index.ts` 50–94。管理工具提权与普通入口须物理分离。|

### 2.3 注入之后，谁持有状态

[构建](../../scripts/build.mjs#L20)生成独立的 `world.browser.js`、`official/inject.js`，由 [Vite](../../src/ui/entry/desktop/vite.config.mts#L10) 把 [desktop/preload.ts](../../src/ui/entry/desktop/preload.ts) 打成 `runtime/preload.js`。当前官方路径用 Node 控制器经 CDP 在渲染文档内执行这些能力。它不要求向官方 Electron 主进程注册新 preload。

```mermaid
flowchart LR
    L[Enhancer launcher] -->|spawn| H[Official Desktop]
    L -->|official serve| C[Enhancer controller]
    H --> W[Official window]
    C <-->|CDP loopback| W
    W --> S[Shim + DesktopRuntime]
    S -->|electronBridge| N[Native client and host connections]
    S <-->|binding and replies| C
    C --> D[Installation storage]
    C -.->|optional| B[Board relay]
    B -.-> P[HTTP / CLI / MCP]
```

`O/launch.ts` 131–186 访问回环 `/json/list`，筛选 `type=page`、去查询和片段后为 `app://-/index.html` 的页面，检查 WebSocket 同源、同端口、无账号信息。`O/attach.ts` 25–114 管理握手、超时、请求 ID 和取消。`O/board.ts` 162–262 添加随机 `Runtime.addBinding`，通过 `Runtime.evaluate` 装入[桥接](../../src/ui/entry/official/inject.ts#L40)，从 `electronBridge` 读初始资料，再传入仅提供 `electron.ipcRenderer` 的模块接口执行 preload。原生请求转给 `sendMessageFromView`，管理请求经 binding 回控制器，后者按通道分派。shim 在缺 `process` 时把平台写成 `darwin`（30–34），须消除对该占位值的能力判断。

[窗口运行时](../../src/runtime/preload.ts#L698) 持有该文档的服务、UI、监听和执行连接。切换模式只卸载界面，文档替换、`pagehide`、退出才退役运行时。`O/board.ts` 335–380 每秒核对页面，每个目标一个任务和一组 watch，掉线、加载或崩溃后重试。端口文件数值变了才刷新缓存的端口，首次 ready 后只写一次 `board.json`，已有连接不会仅因目标退出列表而立刻被取消。`currentService`（468–494）只核应用 PID、服务存活与会话协议，不核实际加载版本、当前端口、窗口功能或升级后的宿主。

[看板转发](../../src/runtime/board/broker.ts#L25) 只选一个当前窗口，按账号取消旧等待。[HTTP](../../src/compat/server.ts#L94) 94–105、222–257、295–339 有 Host、Origin、令牌与回环校验，默认端口 `18767`，旧原地 `18768`，可配置。这些保护不覆盖 CDP。`src/compat/service/{identity,process,receipt,private-file}.ts` 使用构建和配置摘要、私有凭证、Unix 权限及 Mac/Linux 启动身份。Windows 不能靠打开一个开关恢复全部公开能力。

### 2.4 注入成功后仍会阻塞的能力

- **原生 Windows 主机账本。** [world.ts 752–768](../../src/extensions/desktop/world.ts#L752) 与 [connection.ts 995–1001](../../src/extensions/desktop/connection.ts#L995) 都要求 `codexHome` 以 `/` 开头。默认 `taskState=host`，[task-store.ts](../../src/extensions/session-authority/task-store.ts#L290) 29–36、322–388、402–423 经 `command/exec` 使用 POSIX 工具创建私有目录、核身份并以硬链接排他发布修订。优先级（`b84d6046:src/extensions/session-authority/priority.ts#L65`） 共用此路径。盘符或 UNC 路径会被现有判断拒绝。需先实测官方实际返回值及可用命令。按执行主机选能力，支持 Windows 路径、所有者 ACL、无覆盖提交、并发和重读。不能绕过官方授权直接代写，或改用另一份本地账本。
- **项目与云端。** [storage.ts 108–155、216–227](../../src/runtime/board/authority/storage.ts#L108) 仅为旧 `desktop` 或 Linux 提供 `board-project-journal`。`R/preload.ts` 211 暴露调用，`src/extensions/service.ts` 805–817 看设置及端口是否存在。启用功能前需对真实通道做能力协商，保留官方项目操作。Chat/Work 另按安装、账号、用户、工作区和来源划分。`R/board/authority/cloud-write-owner.ts` 已有三平台进程创建时间逻辑，可提取复用。
- **Mac 冲突提示。** [notice-loader.ts 75–135](../../src/installer/official/notice-loader.ts#L75) 只读 `webview.asar`，按 [session-notices.ts 133–144](../../src/installer/official/session-notices.ts#L133) 两个摘要选择模块，在内存用断点、函数替换和重载调整原生提示。遇草稿、附件或不匹配时跳过。没有磁盘补丁，但会改变原生执行，且断开不能保证还原已加载函数。建议从默认路径撤出替换和重载，保留原生提示及可由公开事件实现的增强展示，单独验收冲突、重试、分支和无重复提交。

<a id="design"></a>

## 3. 统一架构设计

### 3.1 一个生命周期，十个检查点

以下是目标设计。启动器和短生命周期控制器只管理自己的程序、回执和签名运行时。官方应用保有登录、原生授权、会话执行、Composer、项目、工作树、远程连接和原生交互。增强层负责界面及按资格核实的会话管理。平台适配层只实现发现和验签、启动与进程句柄、套接字归属、用户锁与私有 IPC、安装发布和卸载。会话业务不按桌面 OS 复制。

|步骤|成功条件|失败与恢复|
|---|---|---|
|1 检测|从系统注册信息定位，规范化真实路径，核验发布者、包身份、架构、构建和关键文件。|缺失引导官方安装。多个可信安装要求明确选择，不能只按文件名选第一个。|
|2 安装或更新入口|只向自有路径安装已签名版本，固化稳定用户数据根，读取兼容清单。|安装事务失败保持上一个入口和数据。未知宿主只开放诊断和官方启动。|
|3 受控启动|按用户、登录会话和规范化官方资料根互斥。核对是否已有实例，冷启时使用官方默认环境。|已由同一健康控制器管理则聚焦。普通实例、其他资料或归属不明，提示先保存并完全退出，再从增强入口重开。|
|4 核对身份|保存本次 OS 进程句柄或等价身份、创建时间、登录会话、宿主指纹和随机启动代号，核对监听者。|拒绝旧 PID、路径替换、多主进程和不可见属主。拒绝时不发送终止信号。|
|5 连接|实际监听仅为预期回环地址，端口文件属于当前资料，连接前后复核，目标、文档和主框架一致。|同端口换主、重定向、导航或证据过期即关连接，作废未决资格。|
|6 注入|只读能力探测成功后，从已验证版本装入 shim 与 preload，每个目标文档仅一个活跃实例。|任一载荷或桥接不匹配即停止，撤销己方资源。绝不修改官方文件或强制刷新草稿。|
|7 功能确认|分开记录进程、连接、桥接、登录等待、UI 挂载、只读回执和各能力状态。|离线或登录页可等待，提供取消和重试。没有工作区不能报管理就绪。写操作临用时重新核对。|
|8 监控|按文档代次持续跟踪进程、端口、窗口、服务心跳、访问和 watch。|原进程换端口也须完整复验。旧代次失效，限次退避重连。丢失写回执先读回，不重放。|
|9 退役|停服务与退出应用分开，撤销调用、绑定、监听、订阅和本代回执，退出控制器。|崩溃后下一次启动核对残留。端口未消失时明确提醒用户完全退出官方应用。|
|10 宿主更新|版本、签名、目录、资源或 PID 变化即回到检测，重新选择适配。|自动重启未带参数的实例按普通窗口处理。无兼容版本禁用增强，数据不降级。|

### 3.2 安全边界与失败策略

|需要防止的结果|建议控制与验证|仍有的边界|
|---|---|---|
|局域网可达或端口归属不明|保留随机端口，拒绝通配、额外 IPv6、非回环、多监听者和无法检查的监听。禁用代理和 HTTP 重定向，限制响应大小与超时，校验 WS 路径与目标 ID。真机分别查 IPv4/IPv6 绑定和隔离测试网的不可达性。|参数表达意图，实际监听才是证据。事后检测不能消除刚启动时的暴露窗口，未知构建应在传参前阻断。|
|接错应用或接到旧端口|只接受本次启动或经私有 IPC 确认的同代控制器。验证文件属主、链接、时间和内容变化，端口不变也重查。把 OS 实例、实际连接、目标和文档串联。先核归属，再做最小无副作用探测，最后才下发代码。|端口文件、URL、进程名、PID、浏览器 ID、随机 binding、可写 JSON 均不能单独授信。单次快照与实际连接间仍有竞态，需用已连接套接字复核。|
|恶意本机客户端另接 CDP|缩短带调试的进程寿命，启动前披露风险，私有控制接口采用同用户凭证检查、短期随机挑战和最小指令集，日志不落 WS 地址、令牌、正文或账号。企业要求隔离时验证系统强制访问控制能否限制实际 CDP 客户端。|私有 IPC、随机端口、仅本机、防火墙和 HTTP 令牌都不能替官方 CDP 完成鉴权。回环通常跨本机用户。无法约束不可信本机进程时，受此需求约束的设备不支持增强。|
|窗口串用、导航后越权|固定主框架及当前默认执行上下文，检查 `Runtime.bindingCalled` 的 `executionContextId`、来源、代次、方法、参数结构和上限。导航、上下文销毁、目标消失、连接替换立即撤销。现有 `O/board.ts` 162–205 仅校验部分字段，未核该上下文。|同文档脚本可见全局桥。严禁暴露任意代码、文件、命令或通用 IPC。会话操作仍按账号、来源、主机、工作区、执行事实、目标和版本复验。|
|双击、两份安装、并行升级和进程崩溃|锁键以规范化用户和官方资料为准，跨解包目录共享。锁覆盖检测、启动、控制器就绪和发布回执。后到者聚焦或等候。私有目录内原子发布回执，删除前比较代号。控制器心跳失效时渲染器自主退役，迟到结果不可恢复授权。|Linux 的内部锁标志、Windows 短互斥、Mac PID 回执均不足以证明全流程互斥。显式停止不能清掉后继实例。强退时不得依赖单次 `finally`。|

平台实现建议见[资料 A、W、F](#sources)。Mac 用系统签名要求匹配已安装包及运行代码，结合启动时间、用户、主可执行文件和实际监听归属。先在普通用户下验证系统进程及套接字查询的可见性，工具输出不充分就停止。Windows 用进程句柄、创建时间、令牌 SID/会话、实际包完整名及映像路径比对，查询双栈 TCP owner PID，控制管道只接受本机目标用户。Fedora 用 RPM 文件归属和签名信任链、进程启动标识、UID、组、实际 socket inode 与 `/proc` FD 关联，遇 `hidepid`、SELinux 限制只降级，不能改系统策略。Unix 控制套接字置于用户私有运行目录。

**官方入口的保证范围。** 新安装不替换官方快捷方式、URL 协议、默认文件关联或用户同名桌面文件。从完全退出状态点击官方图标不得带增强参数或启动服务。若系统把原生点击或深链转交给已增强的单实例，该文档仍处于原状态。不能在不接管原图标的前提下保证两种会话同时隔离。须实测双向顺序并提示用户完全退出再切换。点击「停用增强」只撤增强，点击「退出 Codex」交由用户走官方退出流程。

**按实际安装渠道核验宿主升级。** Mac 官方路线保留宿主更新设置，`README.md` 93 记载重启丢参，只有副本 `I/launch.ts` 37 禁用 Sparkle。不能据此推定每个新构建都使用同一更新器。实测时记录升级前后 bundle 路径、签名要求、CDHash、构建、默认资料和权限。Windows 区分商店、独立 MSIX 与企业托管更新。[官方部署说明](https://learn.chatgpt.com/docs/enterprise/windows-deployment)列出商店自动更新和组织控制的更新渠道，版本变化后重新解析注册包、执行别名、路径与 PID。未识别的安装类型必须给出明确诊断。Fedora 按 [OpenAI Linux 指南](https://learn.chatgpt.com/docs/linux/linux-app)由包管理器更新，核验前后包标识及签名源，不能在事务中间认定新旧文件组合可用。本报告将 Fedora 限定为现有 x86_64 适配范围，其他架构没有测试承诺。

### 3.3 复用 Release Store 的条件

保留 `I/release/store.ts` 58–120、123–164、245–275 的内容寻址、暂存、文件复核、锁及 `active.json` 的 `current/previous` 思路。当前 ID 是 `release.json` 字节的 SHA-256，锁由 PID 和 UUID 标识。`system-files.ts` 89–98 对临时文件 flush 后 rename。当前没有发行者签名、宿主兼容选择、防重放、启动健康提交或跨平台断电证明。`store.ts` 278–318、`R/board/broker.ts` 58–62、`src/ui/plugin-update.ts` 是本地候选状态与切换，`state/update-candidate` 不等于网络更新服务。

1. **分离版本。** 启动器含平台适配和信任根，通过已签名安装包升级。控制器、shim、preload、桌面能力适配和所需静态资产作为一套经签名的运行时版本切换。官方客户端只走自己的更新。第一版用按需检查和下次冷启激活，无须常驻更新器。若系统锁定在用文件或需提升安装权限，交给独立签名的短时安装助手或平台包管理器，禁止用可写目录的脚本提权。
2. **清单升级。** 以新 schema 描述签名者、密钥代号、通道、递增序号、有效期、平台架构、发行版本、包长度和摘要、逐文件相对路径和摘要、最低启动器、控制/桥接/会话协议、存储读写版本、精确宿主发布者与构建指纹、渲染器和能力集合、撤销项。使用经审查的签名元数据方案，根密钥离线保存，轮换与吊销可演练。静态 HTTPS 托管签名元数据和内容寻址包即可起步。[资料 U](#sources)
3. **先验证再执行。** 安装包内置首版兼容表与完整运行时。缓存只接受未过期、未撤销、与当前宿主及数据相容的签名版本。校验签名和可信序号后才解包，拒绝越界、重复、大小写冲突、链接、重解析点及额外可执行文件。锁内二次验签、逐文件验摘要，并在每次启动、复用、重连及回滚前核对真实构建与当前加载版本。文件变化即停止管理写入。
4. **可恢复激活。** 同卷暂存，先记试运行指针。冷启通过握手、当前文档挂载和无副作用读回后提交健康版本。未登录只算等待，不能触发降版本循环。下载、签名或写盘失败不动当前版本。崩溃后按日志重新核对，隔离失败版本。只允许回到签名策略仍认可且能安全读写现有数据的健康版本，不能盲目选 `previous`。没有合格项时保留数据和纯官方入口。回滚程序不会逆转用户操作。

<a id="cleanup"></a>

## 4. 旧方案清理清单与数据交接

分类以可执行职责为单位。同一文件含多种职责时先拆分，D 放在独立恢复工具中，不能从新产品导入、打包或调用。A 表示迁移结束时从产品、默认构建和现行说明中彻底删除。本报告不实施任何删除。

**最先切断的依赖。** `O/linux-install.ts` 6–7 静态导入原地状态及 RPM 预检，`O/linux-launch.ts` 5 也导入预检，`I/release/store.ts` 19 导入系统路径检查。先让它们指向独立的只读模块，再撤掉旧 CLI 的静态和动态导入。`O/board.ts` 9 依赖 `createBoardRelay`，不能和旧 `createBoardBroker` 一起删除。最后调整打包正向清单和交付断言，再移除旧产物。

### 4.1 A 必须删除

|对象与位置|实际依赖、删除影响及前置动作|
|---|---|
|`scripts/install-copy.sh` 10–61、`install-in-place.sh` 15–62、`launch.sh`、`uninstall.sh`，`src/bin/codex-enhancer.ts` 25–52、231–275、287–293 的旧分支|`install-copy.sh` 托管 `preview-rpm`，链接 `auth.json`，`install-in-place.sh` 打包后可 `sudo` 安装或升级。删除新建副本、原地装载、检查器、清空用户数据、裸副本操作及帮助。稳定命令先改指官方路径，旧命令只给恢复工具指引，禁止把旧卸载请求误作新卸载。|
|[copy.ts](../../src/installer/copy.ts#L84) 58–105、127–161、219–264，[install.ts](../../src/installer/install.ts#L428) 181–203、280–449、461–525，[launch.ts](../../src/installer/launch.ts#L31) 22–234，`I/status.ts` 的副本健康模型|删除 `cp/ditto` 副本创建、原地备份取源、Loader 链接、补丁重建、独立应用标识、启动确认与失败恢复为可运行副本。移除隔离 `CODEX_HOME`、`--user-data-dir`、私有 App Server socket 和禁用 Sparkle。旧资料需先登记，不随代码清除。|
|`I/constants.ts` 3–34、[startup-archive.ts](../../src/installer/startup-archive.ts#L8) 8–30、[asar.ts](../../src/installer/asar.ts#L139) 43–69、139–188|移除 `loaderStub/inPlaceLoader`、装载代码、ASAR 写入、重算和替换。只读结构解析仍被探测、通知和 `scripts/composer-build*.mjs` 使用。测试归档构造移到专用测试侧，历史标记只供识别。|
|`I/mac/copy.ts` 新副本发布、`I/mac/plist.ts` 写入、[integrity.ts](../../src/installer/mac/integrity.ts#L177) 177–188、[signing.ts](../../src/installer/mac/signing.ts#L39) 39–95|删除改 plist、写 Electron Framework 摘要、重签主程序、Helpers 和库的实现。只读验签与历史核对应保留。自有启动器在发行流水线签名，不能继续调用副本签名器。|
|`I/in-place-bootstrap.ts`、`I/in-place/bootstrap.ts`、[index.ts](../../src/installer/in-place/index.ts#L243) 149–281、321–338、397–416，`archive.ts` 65–98、安装提交及 147–201，`registration.ts` 28–50、64–75，`watcher.ts` 85–126|终止向官方归档放 Loader、系统 control 与运行时发布、重新打补丁、系统级版本切换、用户服务登记及主动轮询、递归清空个人目录。先保全卸载需要的回执、单元模板和原件校验。新安装没有 root 写路径。|
|[runtime/main.ts](../../src/runtime/main.ts#L264) 40–298，`R/board/broker.ts` 98 起 `createBoardBroker`，`R/ipc/guard.ts` 旧 Electron 处理器|只服务被修改宿主的 `session` 预加载注册、`ipcMain`、动态 `extension.js`、截屏和旧日志。先把主框架、导航撤权、回执核对测试迁到 CDP。检查 `R/api.d.ts`、`R/registry.ts`、`src/extensions/extension.ts` 的引用，删去只供动态注册的分支。保留 `host.ts` 使用的解析和 `sidebar-item.ts`。|
|`I/release/store.ts` 167–243、系统/control 发布分支，`I/release/package.ts` 88、`manifest.ts` 的原地协议与 `runtime/main.js` 要求|`stageCopyInstaller/replaceCopyInstaller` 用 `copy-*.json` 和 `mv --exchange` 维护副本。删除该交换、系统发行库激活及旧产物必选项。先替换发布门槛，避免保留空壳来骗过检查。|

### 4.2 B 必须重构

|位置|保留的价值与需要解除的依赖|
|---|---|
|`package.json`、`src/bin/{codex-enhancer,codex-session-board}.ts`、`scripts/{npm-install.mjs,install.sh,package.sh,build.mjs,emit-node.mjs}`、`.mcp.json`、`.codex-plugin/plugin.json`|统一 `detect/install/start/status/stop/update/rollback/uninstall` 与全部快捷方式的同一实现。开发命令分离，公开版禁用任意 `--app/--profile/--data-dir/--destination`，内部免锁标志和裸 `serve` 不能越过验证。改副本描述与旧包名，MCP 使用受控二进制和稳定数据根。|
|`I/detect.ts`、`I/official-rpm.ts`、`I/in-place/target.ts` 33–131、181–232、`I/mac/{plist,signing}.ts`、`O/{launcher,launch,windows,linux-process,linux-launch}.ts`|先把只读探测、系统路径、RPM 对照和签名验证迁出旧模块。统一进程归属与信任结果。Mac 官方启动当前没有调用 `verifyMacSignature`。新入口用自有图标，禁止覆盖同名非受管目录、链接和原应用。|
|`O/linux-{install,command,migration}.ts`、`I/{constants,paths,system-files}.ts`、`src/node-env.d.ts`|从 `inPlaceStatus` 改为最小只读遗留探测。取消新建 `chatgpt.desktop` 覆盖及原版转发。移除 `testApp/runtimeMain/inPlaceRuntime`、副本私有目录、`CODEX_ENHANCER_SOURCE/AUTO_OPEN/LOG_STDOUT/BRIDGE_SOCKET` 产品入口和仅供副本的环境改写。保留受控状态目录及测试专用来源。|
|`O/{board,attach,notice-loader,session-notices}.ts`、`src/ui/entry/official/inject.ts`、`R/{preload,board/broker,board/authority/ports/host,board/authority/storage,board/authority/storage-worker}.ts`|落实第 3 节的主框架、心跳与代次撤权。改成按能力装配，移除 `desktop` 专用分支、硬编码平台、旧 `ELECTRON_RUN_AS_NODE` 兜底及依赖入口的项目日志差异。先确认内置 Node 的 SQLite、Worker、日志及所有现役通道。|
|`src/compat/service/{identity,process,receipt,private-file}.ts`、`src/compat/{client,server}.ts`、`src/extensions/desktop/{world,connection}.ts`、`src/extensions/{project-identity,project-management,session-authority/task-store,session-authority/priority}.ts`|移除原地根与 `18768` 隐式选择。补 Windows 进程、ACL、私有文件和原生主机语义，分别验证本机、SSH、Remote Control。公开服务单独协商。保留项目原生路径及存储身份，不能只改路径正则。|
|`I/release/{manifest,package,store}.ts`、`src/ui/plugin-update.ts`、`scripts/board-candidate.py` 15、55–80、`.github/workflows/windows-launch.yml`|构建按平台产出自有签名包，运行文件正向清单独立于测试和源码交付。移除将同一目录换平台标签即当作多平台构建的假设。三端统一选择、激活、撤销和失败报告。|

### 4.3 C 保留公共能力，D 限期保留恢复能力

|类别与路径|依赖与处置|
|---|---|
|C · `I/file-hash.ts`、`I/asar.ts` 70–138、189–194、`I/system-files.ts` 39–144、`I/protected-data.ts`|保留摘要、只读归档、原子文件、私有账本锁和删除保护。删掉会破坏构建指纹、历史保护和业务并发控制。保护名单不是完整备份。|
|C · `R/{host,preload,requests,window-rpc,mode-menu}.ts`、`R/board/{broker,file-watches,authority/*}`、`src/extensions/desktop/`、`src/ui/entry/{desktop,standalone}/`|保留文档实例、`createBoardRelay`、`createBoardAuthority`、原生连接、取消等待、监听清理、UI 和按范围的管理与恢复。`desktop` 在 UI 目录表示窗口展示，不能按名字全删。遵守[桌面请求契约](../subsystems/desktop-requests.zh.md)。|
|C · `src/compat/`、`src/migration/{legacy,database,files,runtime,projection,ledger,retirement*}.ts`、`scripts/host-task-migration.md`、`scripts/session-retirement.zh.md`|保留 HTTP/PWA、CLI、MCP、SQLite 备份和显式绑定、分区及优先级保全。其生命周期由数据需求决定，不与副本安装同时退役。`database.ts` 44 的热日志锁依赖 `flock --fcntl`，跨平台无等价证明时禁止在线导入。|
|D · `I/{restore,status,install,copy}.ts` 的回执、指纹和路径隔离，`I/mac/copy.ts` 12–27、34–97，`I/mac/signing.ts` 8–37|历史两类签名和中断阶段均要识别。只保留识别、验证、封存、恢复原件或隔离旧目录所需最小逻辑。不得把 `restoreEmbeddedMac` 527–549 创建可启动恢复副本的方法直接带进新产品。|
|D · `I/in-place/{receipt,target,archive,index,registration,watcher}.ts` 的识别和注销，`O/linux-migration.ts`、`O/linux-install.ts` 40–47、105–121|仅处理已登记的恢复、移除和用户数据交接。回执校验、阶段、旧单元精确内容及旧入口标记是清理依据。删除这些依据会让旧用户无法安全退出。|

建议 D 在首次迁移发布及随后两个稳定版本期间保持独立签名、可获取和有回归。退出条件是已知安装类型均完成恢复演练、支持期内无未解决的可恢复失败、已发布离线恢复说明与可验证工具。任一条件未满足则延长，按旧系统版本冻结工具和校验材料。产品从第一次统一发行起就不带旧安装或运行功能。

### 4.4 数据清单和切换顺序

先区分三类身份。官方资料由官方应用管理。Codex 管理权威跟随所属主机和存储身份。Chat/Work 的管理记录属于安装实例，迁移到同一安装的后继版本必须有连续性证明。不得按相同会话 ID、同名项目或同一个登录推定两个安装可以合并。[管理归属](../product-principles.zh.md#session-ownership) · [历史导入](../../src/migration/README.zh.md)

|对象与来源|迁移及验收要求|
|---|---|
|旧根目录 `I/paths.ts` 6–38、`O/linux-install.ts` 17–21、`scripts/install-copy.sh` 10–18|枚举有安装回执的开发或解包根 `state/`、XDG 数据下 `codex-enhancer/{official,preview-rpm}`、XDG 状态下 `codex-enhancer/in-place`、经旧启动器确认的自选目录和 Mac 备份。逐用户、逐安装建清单，不能仅检查当前工作目录。|
|`session-board/{config,records,ledger,project-journal,title-activation,legacy-binding}.json`、`legacy-migration/snapshot`|现有 `O/linux-migration.ts` 8–63 只在空目标复制这六项和快照，验证对象及字节。保留原始设置和导入绑定。旧标题配置留作核对，不恢复标题写入。`src/extensions/settings.ts` 47–62 对部分旧配置采用 `migration`，不能擅自改为 `host`。旧 SQLite 按库备份并验证 WAL，绝不覆盖目标。|
|`cloud-records.json`、`cloud-catalogues/`、`cloud-workspaces/`、`cloud-writes.json`、`history-sync/`、`task-cache.json`|以上导入器未覆盖。对照 `R/board/authority/` 下 `storage.ts` 49–55、115–118、217，`cloud-catalog-store.ts` 304，`cloud-write-store.ts` 55 和 `cloud-history-sync.ts` 189。保留目录版本、工作区选择、原生写入回执、历史同步断点和限制。核对未决操作及写者失效，不能重发。缓存独立封存，可重建须先证明。|
|主机 `enhancer-tasks-v1-*`、`enhancer-priorities-v1-*`、`identity`、修订与 `migration-v1.json`|按所属主机复用，核对范围、存储身份、修订、操作号和人工决定。独立副本 `state/codex-home` 可能另有会话、草稿、附件或工作树。不能把它当缓存删除，也不能把文件直接搬入官方 `~/.codex`。无官方导入途径的资料只导出保全并报告未迁。|
|原生 `state/{user-data,codex-home,xdg-config}`、系统偏好、钥匙串、`auth.json` 及可能存在的软链接|不递归跟随链接，不收集、合并、复制令牌或继承系统授权。让用户在原版自行登录。只核对登录连续性和可见项，必要时按产品支持的方式导出草稿附件。保留原生项目、工作树及官方文件关联。|
|`state/{official/launch.json,official/board.json,releases,update-candidate}`、`session-board/board-service.json`、`*.lock.sqlite`、`upgrade-watch.json` 和日志|进程、端口、凭证、锁和更新指针不得导入新授权或发行选择。停写后把必要诊断脱敏并封存，重建临时资源。旧发行 ID、`install.json`、`copy-*.json`、未提交的 `.tmp` 和异常件先留作恢复依据，核清用途再处置。|

**切换事务。** 只读盘点 → 保存草稿与附件并核实所有旧写端停写 → 安装树外私有备份、逐文件摘要与独立恢复演练 → 按来源和身份预览差异 → 空目标同卷暂存、校验再发布 → 复读数量、业务键、版本、备注、优先级、归档与未决清单 → 按范围启用，记录可重入的迁移 ID。源改变则废弃本次候选并重盘。非空目标保留双方，逐项做版本条件提交或用户确认，严禁静默跳过、最后写入胜出或自动重放。发现重复活跃写端立即冻结相应范围。失败保留原件、目标和差异报告，回退只切换增强程序或隔离新导入目录。

独立待办、旧关联、墓碑和附件仅交[保全工具](../../scripts/session-retirement.zh.md)处理。在线副本 `cutover=false` 只能还原到独立目录，不授权切换。`task-migration`、`archive-migration` 与 `codex-session-board migrate` 是不同事务，不随安装自动运行。历史记录有 34 条未交接，不能据此认定今天还剩同一批，也不能假设已清零。[已有交接证据](../../acceptance/product-release-final-20261214.zh.md)

### 4.5 旧用户退出路径

**Fedora 原地版。** 先按第 4.4 节逐个用户保全，确认所有登录会话中的官方应用、旧服务和写端退出。历史 `I/in-place/index.ts` 50–123、282–319、360–408 使用管理员权限与 RPM 事务锁。新安装器只读识别，禁止自动调用此逻辑。推荐由受信任的独立恢复工具协调，系统文件恢复优先交给官方签名 RPM 的包管理器。旧版工具的同版备份还原仅是处理既存损坏的历史能力，须另行确认、留痕，绝不进入正常产品。

|观察到的状态|安全处理与验回|
|---|---|
|`/var/lib/codex-enhancer/installation.json` 完整，`preparing/prepared/installed/removing`，可能带 `nextPatched`|用 [receipt.ts 43–89](../../src/installer/in-place/receipt.ts#L43) 与 [archive.ts 99–137、203–226](../../src/installer/in-place/archive.ts#L99) 对照事务、精确包、原件、前后两份补丁证明、权限、属主、摘要、时间和扩展属性。只允许结束卸载或恢复原状，不续装。`preparing` 须证明原件未变。|
|仍是已知补丁，或 RPM 已覆盖 Loader|已知补丁先核对 `original.asar`、RPM 归属、主程序、后端和恢复渠道。可优先通过官方包修复，释放工具锁后交包管理器，结束再取锁复验，避免死锁。若已为可靠原件或新版原件，按 `kept-rpm` 保留，禁止旧备份覆盖新版。核验 `rpm -V --noscripts chatgpt`、原生入口及无 Loader。|
|回执缺失、来源和备份不符、路径异常、事务被占用或社区版 `codex-desktop-*`|停在诊断和备份。社区版被现有 `receipt.ts` 50–54 明确拒绝，交对应版本可信卸载流程。无法匹配时由管理员核验并通过对应软件源恢复。不得猜测路径、跨包恢复、自动运行旧安装器或覆盖不明内容。|
|原版恢复已验|按 `I/in-place/registration.ts` 52–89、136–165 和 `watcher.ts` 6–72 核 `/etc/systemd/user/codex-enhancer-upgrade-check.{service,path}`、`default.target.wants`、`graphical-session.target.wants` 的内容、属主和链接。只停用自有单元，逐用户核验重新加载及下次登录。逐一核 `control`、`.control-stage`、系统 `state/releases`、`.receipt-*`、资源目录的事务 `.stage` 和 `.codex-enhancer-next`。未知文件单列，不照搬 `cleanInstallation` 的递归清理，最后注销回执。|

**Fedora 预览副本与旧桌面文件。** 私有 `preview-rpm/state/test-app`、部署根的 `state/test-app` 按 `install.json` 确认。先保全关联目录，停旧写端，隔离程序和 `.codex-enhancer-link.json`。用户 `applications/` 下的 `chatgpt.desktop`、`codex-desktop.desktop`、`codex-enhancer.desktop` 只按标记、预期目标和内容一致性清理或更新。保留自定义修改、原生协议和默认应用。`X-CodexEnhancer-Managed=true` 单独不够。

**Mac 独立副本。** 先区分 `~/Applications/Codex 看板.app` 启动器、`state/Codex Enhancer.app` 副本和以签名及真实路径确认的系统应用。只读核对 `state/install.json`、`state/.mac-copy/{pending.json,candidate.app,previous.app}`、`.mac-copy-lock`、`backups/mac-<CDHash>.app` 或旧 `<archive>.mac-signature` 与对应 ASAR。`I/install.ts` 141–166、`I/mac/copy.ts` 54–87 的旧恢复流程可能发布回执、换目录或删除暂存，盘点时不能直接调用。先把未完成事务按摘要登记。

按第 4.4 节导出后，复核副本非系统路径及账本交接。停用旧入口，将已确认的副本和专用备份隔离保留，用户验收后另行决定处置。`I/restore.ts` 26–65 原本恢复副本内容，不会卸掉新版启动器。新流程无需重造可启动副本，不能将备份写回 `/Applications`。如另有手工改包或签名异常，只引导官方重装。旧版专用偏好和授权不随程序删除或自动移植。

**Windows 与旧官方入口。** 读取 `.lnk` 实际目标、参数和受管脚本，核实原解包根与配置。退出旧控制器后导入自有数据，按回执替换或禁用匹配的快捷方式、`launch.ps1` 和失效指针。保留用户自定义快捷方式、应用执行别名、WindowsApps 与官方用户目录。Mac 旧启动器同样先核 bundle ID、路径与目标，再替换自有入口。

### 4.6 测试、验收和说明一起迁移

|类别与范围|必须完成的变化|
|---|---|
|A / D · `I/{install,launch,asar}.test.ts`、`I/mac/{copy-signature,integrity}.test.ts`、`I/in-place/{archive,control,watcher}.test.ts`、`I/test-support/archive.ts`|移除新建、签名、打补丁等正向安装断言。旧回执、损坏备份、卸载、换包、中断、重试测试移入隔离的 D 套件。保留只读解析和拒绝不明来源。|
|B / C · `I/{paths,protected-data}.test.ts`、`I/release/store.test.ts`、`O/*.test.ts`、`R/{registry,ipc/guard,board/broker}.test.ts`、`scripts/check-session-boundary{,.test}.mjs`|保留身份、竞争、回退与保护。替换旧必需文件、启动器签名假设、Mac 已退出 PID 成功断言、旧主进程装配豁免和 `desktop/official` 双通路预期。`A/{board-fixture.mjs,shared-ledger.test.mjs}` 改测两个官方控制器竞争同一账本。|
|A / B · `A/live/{mac-copy-accept.py,board-accept.py,collect_evidence.py,fedora-rpm-smoke.sh,fedora-rpm-fixture.cjs}`、`A/fedora-{observer,tail}.mjs`|Mac 调度和收集器绑定 `copy`，Fedora smoke 调 `install --in-place`，观察器找 `loader-entered` 与 `state/test-app`。移除旧安装生成器，改采新入口的主机、控制器及窗口证明。|
|B / C · `A/live/composer/run-{native,rpm,installed}-composer.sh`、`A/live/sidebar/run-{native-sidebar,native-integration,native-runtime,native-drawer,enhanced-modes,stock-modes}.sh`、`native-{cold-restart,navigation-stop,peer}.mjs`|`run-native-composer.sh` 36、`run-native-sidebar.sh` 18 仍装副本，后者被多组脚本间接调用。`run-rpm-composer.sh` 11–28 临时复制宿主再只读挂载，`run-installed-composer.sh` 依赖用户层原版桌面文件。改用隔离机器内原装 RPM 与系统原入口。保留普通首发、停止、重连、双窗和三模式断言。|
|B · `A/{candidate-map.json,check-candidate.mjs,release_identity.py,delivery_checks.py,release_gate.py,test_release_gate.py}`、`scripts/test.mjs`|替换 `copy/in-place × Linux/Mac` 安装矩阵，加入 Windows 与官方窗口正反例、D 独立证据，校验证据绑定和漏测。把源代码、离线回归与客户安装包拆开，取消旧 `main.js` 必选，要求 shim、preload 和控制器。|
|B / C · `README.md` 11–156、209–240，`scripts/package-install.md` → `INSTALL.md`，`src/{,bin/,installer/,runtime/}README*`、`docs/{architecture,subsystems/desktop-requests}*`、`A/{README,release-gate}.md`|同时更新中英文、示例、升级失败提示、卸载和现场门槛。撤掉副本、原地、签名与手工更新的新装指南。保留历史验收原文和证据版本，当前入口只链接历史恢复说明。产品定义继续单一维护。|

<a id="evidence"></a>

## 5. 可行性证据与反例

### 5.1 本次只读复核

|证据层|观察与可复查位置|能支持的结论和限制|
|---|---|---|
|现场，Fedora 45 x86_64|`rpm -qi chatgpt`、`rpm -qf`、`rpm -V --noscripts chatgpt`。包 `chatgpt-26.1209.21633-1.x86_64`，RSA/SHA512 Key ID `4a3b4a566c4660e4`，文件核对退出 0。`requireCompatibleRpm()` 返回 `owl`、`.vite/build/early-bootstrap.js`。启动脚本原样转交参数。|五件 SHA-256 全值与 `I/official-rpm.ts` 15–21、42–43 相符，按 `ChatGPT`、`codex-launcher`、`app.asar`、`resources/codex`、`webview.asar` 顺序前缀为 `2791301b`、`8f983245`、`2f513b0d`、`9c63c07b`、`5bd86106`。同机另有未签名社区 `codex-desktop`，未当作官方。已装文件对照不代替对下载 RPM 及可信公钥的独立验签。|
|现场，正在运行的旧版|只读旧 `official` 安装的 `launch.json/board.json`、`/proc`、端口文件和 `ss`。`ownsLinuxLaunch`、`officialPort`、两启动参数、增强 class、服务创建时间与应用 PID/端口对应关系均通过。控制器路径下的清单摘要与目录名一致。|实际运行 `0.9.80-local.20261214050416291566103`，会话协议 1。`codex-enhancer.desktop` 有管理标识，用户 `chatgpt.desktop` 存在但无标识。证明该样本的回环归属与配置，未连接调试端口、读取会话、重启或试装当前主线。|
|自动化，Node 24.23.0|在 `7af15f8b` 用 TypeScript 内存输出与已有 `dist/installer/` 比对，60 个输出逐字节相同。esbuild 内存输出的 `official/inject.js` 也一致。执行下方无写权限子集，22 通过、0 失败、0 跳过。|覆盖端口、目标、回执、停止保护、握手清理、Linux 监听和入口、Windows 快照、Mac 提示及 shim 退役。其余 `dist` 存在差异，包含二次打包和不同源码，未用于宣称全量构建通过。未跑会重建 `dist` 的 `npm test`。|
|只读反例，清单|内存模拟文件列表和清单同步排除单个文件，调用 `verifyRelease('.', 'linux-official')`，未改磁盘。缺 `official/inject.js` 通过，缺 `runtime/main.js` 被拒。另见 `I/release/store.test.ts` 27–46 最小夹具。|当前检查可接受一个自洽却不能注入的包。此实验检验必需文件规则，文件被改而清单未改仍会被摘要检查拒绝。|
|静态依赖与实包|从 TypeScript import、再导出和字面量动态 import 追踪，`O/linux-install.ts` 经 `inPlaceStatus` 到全部七个原地实现模块。`O/board.ts` 和兼容 CLI 经 `store.ts` 19 到 `in-place/target.ts` → `startup-archive.ts`。再核对下方两份历史归档。|可达性不等于执行写入。两包各 769 个普通文件，`dist` 297 个，含 81 个 `.test.js`、10 个 `dist/installer/in-place/` 文件和旧主进程。另有 `src/` 348、`acceptance/` 72、`scripts/` 43。只改入口不能消除发行残留。|

复查子集需先有与受测源码一致的对应构建输出。此命令仅用于开发验证，用户不需要 Node。

```bash
node --permission --allow-fs-read='*' --test --test-isolation=none \
  --test-name-pattern='^(the debugging port|only the Codex app page|the launch receipt|a changed process identity|a late socket|handshake cleanup|a Windows launch|a Windows debug|Linux devtools|the registered App|the original launcher|official RPM identity|the original desktop entry|the stock RPM|replacing the official bridge|official renderer retirement|Mac session notices|notice installation reloads|attaching session notices|an overlapping Mac|Mac resume notices)' \
  dist/installer/official/{launch,windows,linux,shim,notice-loader}.test.js
```

### 5.2 已有证据的适用范围

- **Fedora 真实官方程序。** [安装后的入口](../../acceptance/native-modes.zh.md#安装后的入口)记录 `1bb69464` / `0.8.1`，三个 Fedora 45 KVM 来宾分别安装 `26.1209.21633-1`、`22210-1`、`32027-1`。从桌面文件 Exec 启动，原版无调试和增强标志，完全退出后增强入口注入、普通首发各一次，`rpm -V` 通过。临时账号和回环模型，未验实际图标点击和并发启动。[运行时隔离记录](../../acceptance/runtime-isolation.zh.md)第 41 行还显示强杀控制器后原页面曾继续观察，替换后才回收。须补验始终不接管时的自主退役。
- **Mac 真实机器，隔离副本。** [Mac 模式反例](../../acceptance/native-modes.zh.md#2026-年-12-月-14-日-macos-arm64-补验) 中 `26.1209.41427` 已注入却只有两个菜单，`bfe64348` 修复后出现三项。外层隔离、合成身份、测试副本关闭内层沙箱。仅证明该环境的部分适配。`O/launch.test.ts` 89–115、452–481 更把模拟页面存在且启动 PID 不可用视为成功。这是需要反转的安全断言，不能当正常签名客户端已通过。
- **Windows 部分成功且有失败。** [发布收尾](../../acceptance/product-release-final-20261214.zh.md) 记录 `0.9.81` 的旧客户端未挂载。本地历史附件 `state/acceptance/product-release-20261214/final.zh.md` 111 另记录 `0.9.83`，Windows 11 x64 26100 离线快照、官方客户端 `26.1120.6357.0`。快捷方式、进程、回环和页面已见，账号加载失败，侧栏未现，挂载超时退出 1。因果未隔离，不能断言联网即可解决。[Windows CI](../../.github/workflows/windows-launch.yml#L9) 只跑指定测试和快捷方式创建，`windows.test.ts` 56–70 用真实测试监听者，未验证官方升级。
- **历史门槛未通过。** 同一附件 1–26、96–111 对应 `5bc08591`，`0.9.83` 自动断言 154/154，现场 3/24，安装 0/19，`releaseReady=false`、退出 2。本次用只读 tar 目录和 SHA-256 复核该目录的 Linux、Mac 两包，摘要前缀 `dddacd842739`、`89113ce63c8c`。该目录不入 Git，外部审阅需对应脱敏原件。历史测量不计入新候选。

**仅有机制依据或尚未解决。** Mac 默认权限下可否稳定证明监听归属，Windows 当前官方版本的别名、PID、登录后挂载和本机管理，三端真实 N→N+1 宿主升级、默认资料能否持续允许调试、控制器独立退役、分发签名和商业授权均待验。当前 Fedora 的旧版现场与 22 条夹具不能填补这些项。

<a id="plan"></a>

## 6. 分阶段迁移实施计划

先冻结旧路线增量。P1 与 P2 可并行，P3 依赖 P1，P4 依赖前三项。必须先有可独立取得的恢复工具和通过的专项验证，才能做面向用户的切换。各阶段按范围小步提交，代码、上下文、夹具与现场回执分别记录。

|阶段、目标与前置|修改范围|验收标准|回滚与用户影响|
|---|---|---|---|
|P0 冻结基线。前置为批准本边界|仅新增隔离验收用例、文件清单与检查脚本，标识 A/B/C/D|复现 Mac 已退出 PID、Windows 空侧栏、原生盘符被拒、缺 shim 可过、目标非空跳过、控制器消失。建立原装客户端 N 与升级 N+1、旧回执的受控样本。|保留失败样本，回撤新检查配置。现有用户不变。|
|P1 证明唯一接入。依赖 P0|`O/*`、只读系统探测、`R/preload`、`world/connection`、账本与项目通道|三端普通用户、默认资料、官方签名不变且完整沙箱下逐项通过第 6.1 节。Windows 原生本机必须能可靠读写并拒绝竞争旧版本。Mac 证明监听归属。|失败平台不开放增强，只保留官方入口和诊断。无旧路线替补。|
|P2 建独立恢复工具。依赖 P0 的样本|第 4 节 D、数据清单、卸载回执、冲突报告与离线说明|每种旧布局在隔离环境验证重复执行、中断、缺件、换包、两个用户、非空目标和身份冲突。原始文件或经批准的转换逐件可追溯，恢复到独立目录复验，未决无重复写。|暂停切换，保留所有副本、未决清单与原生工作树。仅旧安装的确认修复可能需管理员。|
|P3 统一启动、状态与发行。依赖 P1|稳定启动器、平台适配、私有 IPC、Release Store v2 设计、UI 健康回执、客户包|无 Node/npm 的干净系统安装、启动、授权、升级、回退和卸载。错误签名、失效元数据、缺文件、不兼容宿主和旧数据写端全部拒绝。正式包不含 A/D。|切回仍获签名策略允许的健康版本。未兼容时只用官方入口。无需改动登录。|
|P4 退役旧实现。依赖 P1–P3|删除 A，完成 B，隔离 D，同步第 4.6 节文档、CI 与发布清单|第 6.2 节残留检查通过，只有一条可执行接入链，兼容工具仍可独立获取。清理前后会话与交互回归一致。|暂缓交付，恢复受影响的公共能力或恢复工具。用户看到旧命令的安全迁移指引，不能再新装旧方案。|
|P5 三端签收与分批切换。依赖 P4、签名身份及专用账号|原生签名流水线、证据收集、迁移预览、兼容清单和停止推广开关|同一源码提交对应三个独立安装件，逐包验签并满足全部平台、升级、安全、业务和迁移断言。新门槛 `releaseReady=true` 且退出 0。先内部 Fedora 试点，再分平台小批验证，三端都签收后才能称统一正式发布。|停止推广并撤销问题组合，保留官方应用与现有数据。已切换用户不用回装旧方案，未切换用户保留导出和恢复能力。|

### 6.1 每个平台必须交付的现场证据

|场景|对照、预期及判败条件|
|---|---|
|安装、入口和归属|无开发工具的普通账号，记录 OS/架构、官方来源/版本/签名和关键资源摘要。原图标冷启动无新增增强参数、服务或标记。再从新入口冷启、重复点击、两入口竞争、不同安装根争用、已有普通窗口和深链。每个资料根至多一名控制器，每个文档恰好一次挂载。非受管进程零终止、安装器对官方目录零写入。|
|受控连接反例|隔离夹具覆盖端口文件残留、端口占用、同号换主、PID 重用、监听查询失败、双栈通配、非目标页面、子框架、重定向、导航、旧回执和乱序。每项均应拒注入或撤权，零错误写入和跨窗回执。另验实际可达范围，记录本地访问残余风险。|
|登录与会话|离线、未登录、登录中、已登录、换账号分别计时。原生项目、工作树、连接和 Composer 仍可用。侧栏与看板共享一次归档资格和尝试，重新挂载或切换目标不能转移点击。三模式、抽屉、浮窗、附件、单次首发、批准、停止、归档恢复和连接换代按[发布门槛](../../acceptance/release-gate.md)复验。分别验证 Codex 本机、SSH、Remote Control 和 Chat/Work，不能以一个来源代替另一个。|
|Mac 与 Windows 专项|Mac 在 Apple Silicon 真机验证原包与运行身份、带隔离属性的下载、Gatekeeper、公证、权限、升级后 bundle/资料变化和新端口。Windows 11 x64 在相同构建下交叉验证离线/在线与有/无登录，再更换客户端版本，隔离挂载失败原因。核对别名关闭、Store 更新换路径、CIM 受限、SID、ACL、本机账本竞争、受控停止与快捷方式卸载。|
|Fedora 专项|官方签名原装 RPM，标准用户、SELinux enforcing、Wayland/X11、输入法和协议关联。覆盖三版历史构建与待发布构建、社区版并存、RPM N→N+1、升级时正在运行、文件替换与历史原地卸载。系统原入口不依赖 Enhancer 或 Node。|
|更新、退出与回滚|保持启动器不变做一次真实官方升级，分别验证兼容允许、未知拒绝、重启丢参后从增强入口恢复。再固定宿主，分别升级启动器和运行时，注入断网、断电、锁冲突及空间不足。重载、双窗、服务强退无人接管、官方退出后清点监听、订阅、计时器、待决调用和凭证。完全退出后均为零。仅停服务时单列官方进程仍持有的端口。|

每份现场凭证绑定源码 SHA、安装件、运行文件和适配清单摘要、平台版本、真实宿主版本和发布者、测试账号类型、时间、步骤、预期、实测、原始脱敏附件及退出码。标注隔离条件和失败重试，禁止跨平台填补、跳过算通过或用旧候选签收。

### 6.2 清零旧路线的验证方法

1. 对全仓含隐藏入口、生成模板、帮助、工作流、配置类型、测试及交付脚本做下列搜索。逐个命中登记 `生产 / 历史证据 / 隔离恢复 / 无关同名`。仅允许后三类且需复核用途。例如同源账本副本竞争测试仍有价值。

```bash
git grep -nEI -- '(^|[^[:alnum:]_])--(copy|in-place)|inPlace(Loader|Runtime|ReleaseStore)|in-place-bootstrap|CODEX_ENHANCER_LOADER|codex-enhancer-link|patch(StartupArchive|Entries)|sign(EmbeddedCopy|PatchedCopy)|updateEmbeddedIntegrity|runtime/main\.(js|ts)'
git grep -nEI -- 'preview-rpm|state/test-app|mac-copy|install-copy|codex-enh-poc|CODEX_SPARKLE_ENABLED|CODEX_ENHANCER_(SOURCE|BRIDGE_SOCKET)|codex-enhancer-upgrade-check|/var/lib/codex-enhancer|18768|副本安装|原地安装'
```

2. 从 CLI、快捷方式、服务、MCP、更新器、开发脚本和构建入口分别建立静态及动态依赖图。禁止生产可达 A/D、任意路径加载、旧平台分派与官方资源写入。检查无引用模块和旧配置键。用干净工作树与预置旧 `dist` 各构建一次，两次按正向清单复验，避免已删除目录残留。
3. 对三个真实安装件解包审计，拒绝官方二进制、归档副本、改签脚本、旧 Loader、测试和源码树。验签后在专用机器比对安装前后文件、快捷方式、协议关联、服务、进程和监听。升级、回滚、卸载后再查，用户数据及恢复材料逐项列为保留，不能用「目录为空」验收。
4. 实施时在隔离构建中执行类型、lint、测试、候选清单、三平台发布门槛和文档校验。源码回归与客户包烟测分别运行。门槛自身要拒绝漏项、旧回执、签名不匹配、无升级附件、假成功的无工作区状态及旧数据写端。

<a id="distribution"></a>

## 7. 商业安装与分发影响

### 7.1 普通用户流程

从可信发布页下载本平台安装件 → 系统验证发布者，安装自有组件 → 自动识别官方安装和遗留状态 → 仅创建 Enhancer 入口 → 首次启动说明调试范围和退出方式 → 用户确认增强权限，必要时在官方窗口完成官方登录 → 功能自检 → 显示就绪或具体阻塞原因。已有官方进程时引导用户保存退出，不抢窗口。未安装时给出官方获取入口、重检与退出选项，不代装或捆绑官方客户端。全程不要求源码、Node、npm、编译、手动端口或修改官方文件。

|平台|建议首发载体和路径，均为设计|权限、卸载与发布要求|
|---|---|---|
|Mac arm64|签名公证 DMG 内自有 `Codex Enhancer.app`，优先 `~/Applications`，也可由管理员部署 `/Applications`。首版运行时在包内，状态与后续受信版本在 `~/Library/Application Support/<自有标识>/`，日志单独存。|默认普通用户运行。自有助手、Node、应用由内而外用 Developer ID Application 签名，Hardened Runtime、可信时间戳、最小权限。若提供 PKG，再用 Developer ID Installer 签安装包。`notarytool` 提交并查日志、staple 和验证，在干净下载环境测 Gatekeeper。停用后移除自有包和入口，默认保留资料。|
|Windows 11 x64|优先签名的每用户安装 EXE，使用 `%LOCALAPPDATA%/Programs/Codex Enhancer`，状态和发行库分置 `%LOCALAPPDATA%/Codex Enhancer/` 下。开始菜单入口、可选桌面入口、系统卸载登记。|默认无 UAC。仅为受管机器另行评估提升安装。对安装器、启动器、助手与卸载器做 Authenticode 验签及时间戳，核验内置依赖签名和包摘要。通过“已安装的应用”停止己方组件并按所有权卸载。用用户 SID/ACL，测试锁文件和重启待替换。|
|Fedora x86_64|首发建议可由图形软件中心安装的自有签名 RPM，独立包名、自有程序目录和 `codex-enhancer.desktop`。只检测 OpenAI `chatgpt`，不打包其文件。不要求提权的渠道可另用签名用户安装件，复用同一控制器。|系统 RPM 安装/卸载可能要求管理员，运行始终普通用户。DNF 只管理自有包，严禁脚本修改宿主或写用户目录。可沿用已验证的用户 XDG 数据根，运行锁放私有运行目录。卸载由对应包管理器或自有用户卸载器执行。|

所有卸载先撤自己管理的进程与入口，默认保留配置、账本、草稿和迁移凭证。可选的清除数据必须另行展示对象、备份和不可恢复性，不能触及官方登录、原生会话、项目、工作树或关联的其他用户。按用户安装也要阻止目标路径穿越到官方安装目录。

### 7.2 携带 Node、原生化和包体积

**推荐首版使用自有平台原生小启动器，随包携带固定版本、经过签名校验的私有 Node 和完整首版运行时。** 由原生启动器处理可信入口、权限、进程和更新边界，复用现有 TypeScript 控制器。无需自带 Electron，官方窗口提供渲染环境。首装即带上匹配的控制器、窗口载荷、配置和必要离线资源。测试、调试符号、开发脚本和源码另存构建证据。

|方式|体积和启动代价|维护、安全和结论|
|---|---|---|
|系统 Node + 脚本|初始自有包小，依赖安装与路径搜索，Windows 有 PowerShell 冷启。|版本漂移、执行策略、来源和卸载困难，不符合商业用户目标，仅开发使用。|
|原生启动器 + 私有 Node + 完整载荷|增加 Node 和一次子进程开销，首次启动无需网络下载代码。|复用程度高，易做无网络恢复。需跟进 Node 安全更新、许可证和 Mac V8/JIT 权限实测，限制环境变量、模块查找及启动参数。推荐。|
|Node SEA 或类似单可执行封装|仍包含 Node，不能假定显著缩小或加速。|需重做动态加载、`__dirname`、资产、Worker、`process.execPath` 自举和签名验证。可后续测速，不作为首版前置。[资料 N](#sources)|
|完全原生控制器或首启下载|前者可能减少分发体积和冷启进程，后者只减首包，增加首启网络时延。|前者需重写 CDP、账本和 IPC 并重跑回归，后者增加供应链与离线失败面。暂缓两者。|

**测量口径。** 旧 `0.9.83` Linux/Mac tar.gz 分别 2,310,989 / 2,311,058 字节，均不含私有 Node。当前 Linux x64 Node `24.23.0` 单个二进制 126,911,176 字节，`gzip -n -6` 流式压缩 44,969,418 字节，约 42.9 MiB。两者只能说明引入运行时的量级。未测 Mac/Windows 包，不简单相加。应在三端分别记录下载量、安装后占用、升级增量和保留两版的峰值，在同机同资料下对照官方冷启、增强冷启、重复聚焦的中位数和 P95，分段记录签名校验、查进程、端口、首帧、挂载、首次读回及闲置 CPU/内存。当前超时配置不是性能数据。

### 7.3 信任、代码保护与 License Core

- **Apple。** Developer ID 与公证提供站外分发路径。只给自己的组件签名。先按最小 Hardened Runtime 权限测试 Node，确有需要时只给自有执行组件最窄的 JIT 权限。接入使用宿主提供的调试协议，无需预设修改宿主 entitlement、关闭库验证或申请调试其他进程内存的特权。公证通过和 Gatekeeper 放行均须实测，不证明第三方功能获官方许可。[资料 A](#sources)
- **Microsoft。** 统一公司法定名称、稳定发布者和签名策略，用公开信任证书、SHA-256、RFC 3161 时间戳，流水线最小权限并保留验签回执。优先评估 Microsoft Artifact Signing Public Trust 的主体、地区和验证资格，条件不符改用受信 CA 的组织代码签名。跟踪证书轮换，不钉死单张短期证书。SmartScreen 仍会评估新文件声誉，签名、EV 或托管签名都不保证零警告。用真实下载来源、干净设备、企业策略和新版本测提示及误报申诉流程。[资料 W](#sources)
- **代码与授权。** 签名和摘要保护来源与完整性。下发到渲染器的 JS 可观察，压缩混淆只能提高阅读成本。不能放私钥、长期令牌、授权裁决秘密或通用系统桥。后续 License Core 在自有签名进程中校验独立授权，向运行时只下发最少能力和时效。宿主兼容性、用户授权和会话操作资格各自核对。无许可、过期或离线按明示策略关闭相关增强，永远保留官方使用和数据导出。官方登录不作为商业许可证。本轮未设计后端协议或实现服务。

<a id="decisions"></a>

## 8. 最终建议与待决定事项

**批准技术迁移，暂不批准商业放行。** 先用 P0–P2 解决最难逆转的风险。第一批结果应是三个目标系统的原装窗口证据、Windows 原生本机账本判定、Mac 监听归属判定、CDP 暴露范围和一份可独立恢复的旧用户演练。之后再替换安装器与发布门槛。若某构建关闭默认资料调试或无法证明安全归属，停在官方原版并寻求官方支持，不开第二条接入路线。

|待决定事项|建议默认值及影响|
|---|---|
|本机威胁模型和商业许可依据|限可信个人设备，启动前告知端点寿命。要求抵御不可信本机进程的市场暂缓，直至具备可验证隔离。销售前由发行主体确认官方接入、商标及分发条款。|
|签名主体及分发渠道|同一可持续验证的组织持有 Apple 与 Windows 身份及更新根密钥。Mac 站外公证、Windows 每用户安装、Fedora 独立 RPM 优先。若全部首装都不得提权，Fedora 改用签名用户安装件。|
|恢复支持期和离线策略|默认 D 至少覆盖首发及后两个稳定版本。确定元数据离线有效期、撤销传播目标、许可宽限和支持通知安排。未知宿主和已撤销组合不因离线而放开。|

<a id="sources"></a>

## 附录 · 一手资料及其证明范围

查询日期为 2026 年 12 月 14 日。上游文档和代码可能变化，实施时须将实际客户端构建、匹配版本的资料和测试回执一起归档。以下资料未给出 OpenAI 对第三方长期以 CDP 注入并商业销售的支持承诺。

|索引与一手资料|如何用于本调查|
|---|---|
|O · [OpenAI 桌面应用](https://learn.chatgpt.com/docs/app) · [Windows 运行环境](https://learn.chatgpt.com/docs/app/windows) · [Windows 部署](https://learn.chatgpt.com/docs/enterprise/windows-deployment) · [更新日志](https://learn.chatgpt.com/docs/changelog?type=chatgpt-desktop-app) · [Linux 安装与更新](https://learn.chatgpt.com/docs/linux/linux-app)|Codex 已整合进 ChatGPT 桌面应用。按真实签名和构建识别，避免只看产品名。Windows 默认使用原生 PowerShell 和 `%USERPROFILE%\.codex`，另可选 WSL。2026 年 10 月 29 日 `26.1027` 记录 `chatgpt-desktop.exe` 快捷方式跨更新修复，未保证 PID、参数和 CDP 挂载。Linux 预览页列 Fedora 43、44 和由包管理器更新的签名仓库。Fedora 45 是项目实测环境，不扩大上游承诺。要在上游列明版本与本项目目标版本分别取证。|
|E · [Electron 参数](https://www.electronjs.org/docs/latest/api/command-line-switches) · [Electron 上游源码](https://github.com/electron/electron/blob/main/shell/browser/ui/devtools_manager_delegate.cc#L74-L91) · [IPC 安全](https://www.electronjs.org/docs/latest/tutorial/security) · [CDP Runtime](https://chromedevtools.github.io/devtools-protocol/tot/Runtime/) · [Chrome 136 变更](https://developer.chrome.com/blog/remote-debugging-port)|Electron 明列 `--remote-debugging-port`。所查上游源码允许 0 并将监听固定为 `127.0.0.1`，没有证明 `--remote-debugging-address` 是稳定的 Electron 接口。不能用上游 main 或开发依赖版本推断官方二进制。Chrome 136 限制默认资料调试仅作兼容风险先例，不能直接套用到 Electron。|
|A · [Apple 公证要求](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/) · [Hardened Runtime](https://developer.apple.com/documentation/security/hardened-runtime) · [公证工具与票据](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) · [TN2206](https://developer.apple.com/library/archive/technotes/tn2206/_index.html)|嵌套代码先签，外层最后签。区分验证的 `--deep` 和不适合正式签名的强制递归签名。公证审查自有提交物，运行期宿主签名和端口归属须另验。|
|W · [Microsoft SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) · [Artifact Signing](https://learn.microsoft.com/azure/artifact-signing/concept-trust-models) · [资格和时间戳](https://learn.microsoft.com/azure/artifact-signing/faq) · [TCP 端点](https://learn.microsoft.com/en-us/windows/win32/api/iphlpapi/nf-iphlpapi-getextendedtcptable) · [命名管道权限](https://learn.microsoft.com/en-us/windows/win32/ipc/named-pipe-security-and-access-rights)|区分签名身份、文件声誉与企业策略。公网发行应使用公开信任身份。TCP 表提供两种地址族的查询，自有管道必须显式限定 DACL 并核验对端。|
|F · [Fedora 软件包签名](https://fedoraproject.org/security/) · [RPM 验签](https://rpm.org/docs/6.0.x/man/rpmkeys.8) · [桌面文件 ID 与优先级](https://specifications.freedesktop.org/desktop-entry/latest/file-naming.html)|Fedora 自身密钥不能替代 OpenAI 或 Enhancer 的信任根。对第三方包独立核发行者完整公钥指纹、签名与载荷。相同桌面 ID 会参与优先级选择，故不应创建用户层同名官方入口。|
|N · [Node SEA](https://nodejs.org/api/single-executable-applications.html) · [Node SQLite](https://nodejs.org/api/sqlite.html) · U · [TUF 规范](https://theupdateframework.github.io/specification/latest/)|核对所选 Node 版本的资产路径、模块导入和内置数据库能力。TUF 提供签名角色、轮换、有效期和防回退依据。项目尚未实现此协议。|
