# Codex Enhancer 架构

[English](architecture.md) | 中文

[产品原则](product-principles.zh.md)定义目标行为。本文记录实现归属、约束与验证依据。

## 官方窗口与扩展的边界

官方客户端负责 Agent 执行。Enhancer 通过当前窗口的登录与连接管理真实会话。原生分区仅提供历史位置。窗口能显示某条会话，只能作为定位线索。写入前还须按账号核实目标会话在 Codex 所属主机或 ChatGPT 工作区的身份。[复用连接的决策](../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.zh.md) · [桌面请求与连接归属](subsystems/desktop-requests.zh.md)

官方窗口启动器使用由 Chromium 持有的回环调试端点。试验中的管道随最后一个持有进程退出而关闭，端口接入使看板服务重连时官方窗口仍可运行，并保留官方应用包和签名。回环监听限制网络来源，同一用户的其他进程仍可能访问该端点。[启动实现](../src/installer/official/launch.ts) · [安装与恢复](../README.md)

macOS [写入冲突提示](../src/installer/official/notice-loader.ts)需要在原生模块加载前接入。渲染器升级会改变模块名和作用域，安装回执仅对同一渲染器有效。无法匹配时保留原生提示，存在未发输入或已选文件时跳过重载。提示本身不提供执行证据，也不授权重试。

## 原生界面的生命周期

[窗口运行时](../src/runtime/preload.ts)是当前原生文档内会话管理服务的唯一所有者。不同窗口的登录、原生连接与已加载数据可能不同，不能把一个窗口的访问资格交给另一个窗口。实例的[转发器](../src/runtime/board/broker.ts)只选择一个窗口接收公开请求。图中实线表示持有，虚线表示调用。

```mermaid
flowchart TD
    E[Electron main / official service] --> R[Board relay + storage]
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

## 看板状态的边界

[会话看板](subsystems/session-board.zh.md)按 Codex 宿主或 ChatGPT 工作区核对[会话身份](../src/extensions/desktop/identity.ts)，独立于窗口模式和执行环境。[管理归属](product-principles.zh.md#session-ownership)区分 Codex 所属主机权威和 Chat / Work 安装实例内管理记录。[编辑](subsystems/board-edits.zh.md)和[恢复](subsystems/recovery.zh.md)记录这些来源与看板持久状态之间的时序约束。实现入口见[源码导航](../src/README.zh.md)，现场结论见[验收入口](../acceptance/README.md)。

Codex 核对把宿主账本、当前连接和执行实例分开。未加载实例可能把执行中的同一轮返回为中断。中断和系统错误下的失败须有同轮持久终止边界，确认本人停止还要求当前窗口的原生操作回执。[阶段判断](../src/extensions/activity.ts)和[恢复](subsystems/recovery.zh.md)分别约束归列和写入。

[看板](../src/runtime/board/authority/cloud-board.ts)根据客户端会话记录的来源标记区分 Chat 和 Work。这里的 `cloud` 指 ChatGPT 工作区的数据通道，不说明执行地点。显式同步与[窗口被动观察](subsystems/session-board.zh.md#client-data)共用身份核对，目录与决定分开提交。目录能跨重启保留，依赖执行事实的操作须在当前访问重验资格。[恢复边界](product-principles.zh.md#connectivity-and-recovery)

[窗口事件](../src/runtime/board/observation.ts)唤醒对应会话的核对。事件可重复或缺失，持有账本的实例也可能没有执行本轮。后台暂存本次读取，复用同一访问内的稳定视图，当前授权始终重新核对。连接换代立即撤销原访问。[保全工具](../scripts/session-retirement.md)独立处理旧待办材料，运行时只使用会话优先级和迁移冲突清单。
