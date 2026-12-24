# Codex Enhancer 架构

[English](architecture.md) | 中文

[产品原则](product-principles.zh.md)定义目标行为。本文记录实现归属、约束与验证依据。

## 官方窗口与扩展的边界

官方客户端负责 Agent 执行。Enhancer 通过当前窗口的登录与连接管理真实会话。原生分区仅提供历史位置。窗口能显示某条会话，只能作为定位线索。写入前还须按账号核实目标会话在 Codex 所属主机或 ChatGPT 工作区的身份。[复用连接的决策](../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.zh.md) · [桌面请求与连接归属](subsystems/desktop-requests.zh.md)

[独立启动器](../src/bin/codex-enhancer.ts)只接入官方安装和默认资料。应用签名、包资源、登录和沙箱由官方维护。先核实平台构建与已有实例，再通过回环调试连接将运行时交给原生窗口。发现异常时停用增强，保留原生入口。旧副本、归档替换及 Mac 模块重载均不在启动链上。[安装边界](../src/installer/README.zh.md)

[控制器](../src/installer/official/board.ts)只能接收本次启动器交接的实例。按用户互斥，分别验证进程出生、监听范围、套接字两端、目标、主框架、加载器和唯一执行上下文。桥接只接受该上下文的请求。导航、目标消失或证据失效后重新核实。失去心跳时[窗口自行退役](../src/ui/entry/official/inject.ts)。停止控制器不会结束官方进程，完全退出宿主后复查端口。回环限制网络范围，其他本机进程仍可能连接，没有可信设备前提时禁用。

Mac 启动前以两个自建回环监听核验双栈可见性。运行中用[系统套接字采样](../src/installer/official/mac-network.ts)对照目标进程的文件描述符、资料锁和真实连接。Windows 只接入指定的 Store 注册实例，账本在[本机私有 NTFS 目录](../src/extensions/session-authority/windows-ledger.ts)按版本排他提交。官方沙箱组可在默认主目录拥有一条受限的读执行授权。仅父目录允许这条例外，账本须阻断继承并复核每次提交的文件权限。Fedora 只发布和撤下自身登记的入口。各平台的本机检查不授予发布或数据切换资格。

窗口连接与原生模式的适配条件分开核实。可在[当前绑定的客户端](../src/runtime/window-rpc.ts)上确认主机身份，并不能证明该窗口有唯一的模式控件。菜单还要读回[官方选择与命令注册](../src/extensions/desktop/native-modules.ts)，[侧栏](../src/runtime/sidebar-tasks.ts)只在已核实的构建和布局中接管。

[隔离实验](../scripts/compatibility/trial.mjs)核实的包来源与窗口行为不能授权日常资料。新 Fedora 构建的[精确登记](../src/extensions/desktop/fedora-profiles.ts)由启动器和渲染层共享，须经人工审核随产品交付；维修 Agent 不能写入。

窗口协议 2 将安装状态与主机账本分别隔离，阻止历史实现打开新目录。`state/window-v2/` 按安装保管，目标主机上的任务账本按账号写入 v2 目录。安装检查与宿主会话核对相互独立，宿主只访问当前账号的现行账本。独立[历史恢复工具](../recovery/README.zh.md)不授予运行或写入资格。平台验收与切换条件见[三平台复验与恢复交付](../acceptance/official-window-convergence-20261214.zh.md)。

## 原生界面的生命周期

[窗口运行时](../src/runtime/preload.ts)是当前原生文档内会话管理服务的唯一所有者。不同窗口的登录、原生连接与已加载数据可能不同，不能把一个窗口的访问资格交给另一个窗口。实例的[转发器](../src/runtime/board/broker.ts)只选择一个窗口接收公开请求。图中实线表示持有，虚线表示调用。

```mermaid
flowchart TD
    E[Official window controller] --> R[Board relay + storage]
    E --> W[Window watch IDs]
    D[DesktopRuntime] --> S[BoardService + CloudBoard]
    D --> C[DesktopConnection + native sends]
    D --> P[Native events + bounded checks + IPC]
    D --> U[UiHost]
    R -.-> D
    C -.-> W
    P -.-> S
    U --> T[Task sidebar]
    U --> B[Board]
    B --> O[Overlay + focus]
    T -.-> S
    B -.-> S
```

在[已验的三版 RPM](../acceptance/native-modes.zh.md)中，[桌面绑定](../src/extensions/desktop/world.ts)读取的原生侧栏模式 `work` 和 `codex` 分别对应 ChatGPT Work 和 Codex。[菜单](../src/runtime/mode-menu.ts)追加 Enhancer，[窗口状态](../src/extensions/desktop/product-mode.ts)单独记录增强侧栏是否启用。切到 ChatGPT Work 时，当前会话仍可来自本机 Codex。

三种界面选择共享[窗口宿主](../src/runtime/host.ts)和主会话订阅。收起[抽屉](subsystems/navigation.zh.md)后保留视图，暂停看板轮询和导航。完整卸载 `unmountUi()` 释放界面，`mountUi()` 复用原服务。暂时缺少原生挂载点沿用[侧栏重挂规则](subsystems/sidebar.zh.md)。`stop()` 只用于退出、替换或初始化失败。即使没有界面，`pagehide` 仍会退役运行时。下一代按[连接归属](subsystems/desktop-requests.zh.md)和[恢复契约](subsystems/recovery.zh.md)重新核对。参见[打包重入回归](../acceptance/preload-reentry-fixture.cjs)。

原生挂载点和编辑器绑定依赖实际桌面构建。静态分析只能确定候选，需在目标构建的窗口中复验放置、导航、提交和卸载。[侧栏](subsystems/sidebar.zh.md) · [导航](subsystems/navigation.zh.md) · [Composer](subsystems/composer.zh.md)

## 语言的归属

同一文档的各增强界面共用一份[呈现层语言订阅](../src/ui/language.ts)。切换时保留会话控制器、访问身份和原生订阅。独立进程在连接宿主之前就需要[本地资源](../src/i18n/core.ts)。持久化数据与协议值独立于翻译。长期显示的反馈在呈现时求值，名称、模型原文和外部诊断详情单独保留。

在[隔离的 Fedora 窗口](../acceptance/live/run-languages.mjs)里，官方文档语言反映客户端设置，浏览器语言跟随系统。这一观察仅适用于已验构建。新增界面语言不授予识别原生控件的资格。[原生适配](../src/runtime/mode-menu.ts)需独立核验，包括切换过程中不同信号互相冲突的情形。

Chrome 会把已安装 PWA 的名称变化当作应用更新，要求用户审阅。[安装名称](../src/ui/assets/manifest.webmanifest)固定为产品名，页面标题和[应用说明](../src/i18n/standalone.ts)随语言切换。

## 看板状态的边界

[会话看板](subsystems/session-board.zh.md)按 Codex 宿主或 ChatGPT 工作区核对[会话身份](../src/extensions/desktop/identity.ts)，独立于窗口模式和执行环境。[管理归属](product-principles.zh.md#session-ownership)区分 Codex 所属主机权威和 Work 安装实例内管理记录。[编辑](subsystems/board-edits.zh.md)和[恢复](subsystems/recovery.zh.md)记录这些来源与看板持久状态之间的时序约束。实现入口见[源码导航](../src/README.zh.md)，现场结论见[验收入口](../acceptance/README.md)。

[原生操作资格](product-principles.zh.md)与管理状态分开。归档依赖客户端掌握的当前会话、定时任务、导航和撤销上下文。只发宿主写请求会跳过这些处理。由[窗口](../src/runtime/window-archive.ts)或[会话来源](../src/extensions/desktop/cloud-archive.ts)执行，管理层按结果核对投影。

Codex 核对把宿主账本、当前连接和执行实例分开。未加载实例可能把执行中的同一轮返回为中断。中断和系统错误下的失败须有同轮持久终止边界，确认本人停止还要求当前窗口的原生操作回执。[阶段判断](../src/extensions/activity.ts)和[恢复](subsystems/recovery.zh.md)分别约束归列和写入。

[看板](../src/runtime/board/authority/cloud-board.ts)根据客户端会话记录的来源标记区分 Work。这里的 `cloud` 指 ChatGPT 工作区的数据通道，不说明执行地点。显式同步与[窗口被动观察](subsystems/session-board.zh.md#client-data)共用身份核对，目录与决定分开提交。目录能跨重启保留，依赖执行事实的操作须在当前访问重验资格。[恢复边界](product-principles.zh.md#connectivity-and-recovery)

[窗口事件](../src/runtime/board/observation.ts)唤醒对应会话的核对。事件可重复或缺失，持有账本的实例也可能没有执行本轮。后台暂存本次读取，复用同一访问内的稳定视图，当前授权始终重新核对。连接换代立即撤销原访问。[保全工具](../scripts/session-retirement.md)独立处理旧待办材料。
