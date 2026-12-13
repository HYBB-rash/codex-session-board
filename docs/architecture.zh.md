# Codex Enhancer 架构

[English](architecture.md) | 中文

[产品原则](product-principles.zh.md)定义目标行为。本文记录实现归属、约束与验证依据。

## 官方窗口与扩展的边界

实时会话操作沿用当前 Codex 窗口的登录、连接和原生分区映射。窗口能显示某条会话，只能作为定位线索。执行写入还要从该账号和目标主机取得可核对的身份。[复用连接的决策](../.agents/notes/implemented/architecture/2026-11-22-reuse-desktop-connections.zh.md) · [桌面请求与连接归属](subsystems/desktop-requests.zh.md)

官方窗口启动器使用由 Chromium 持有的回环调试端点。试验中的管道随最后一个持有进程退出而关闭，端口接入使看板服务重连时官方窗口仍可运行，并保留官方应用包和签名。回环监听限制网络来源，同一用户的其他进程仍可能访问该端点。[启动实现](../src/installer/official/launch.ts) · [安装与恢复](../README.md)

## 原生界面的生命周期

[窗口运行时](../src/runtime/preload.ts)是当前原生文档内会话管理服务的唯一所有者。不同窗口的登录、原生连接与已加载数据可能不同，不能把一个窗口的访问资格交给另一个窗口。实例的[转发器](../src/runtime/board/broker.ts)只选择一个窗口接收公开请求。图中实线表示持有，虚线表示调用。

```mermaid
flowchart TD
    E[Electron main / official service] --> R[Board relay + storage]
    E --> W[Window watch IDs]
    D[DesktopRuntime] --> S[BoardService + CloudBoard]
    D --> C[DesktopConnection + native sends]
    D --> P[Observation timer + IPC]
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

三模式共享[窗口宿主](../src/runtime/host.ts)和主会话订阅。收起[抽屉](subsystems/navigation.zh.md)后保留视图，暂停看板轮询和导航。完整卸载 `unmountUi()` 释放界面，`mountUi()` 复用原服务。暂时缺少原生挂载点沿用[侧栏重挂规则](subsystems/sidebar.zh.md)。`stop()` 只用于退出、替换或初始化失败。即使没有界面，`pagehide` 仍会退役运行时。下一代按[连接归属](subsystems/desktop-requests.zh.md)和[恢复契约](subsystems/recovery.zh.md)重新核对。原生 Agent 由 Codex 持有。参见[打包重入回归](../acceptance/preload-reentry-fixture.cjs)。

原生挂载点和编辑器绑定依赖实际桌面构建。静态分析只能确定候选，需在目标构建的窗口中复验放置、导航、提交和卸载。[侧栏](subsystems/sidebar.zh.md) · [导航](subsystems/navigation.zh.md) · [Composer](subsystems/composer.zh.md)

## 看板状态的边界

[会话看板](subsystems/session-board.zh.md)协调 Codex 宿主与 App 工作区的数据。[管理归属](product-principles.zh.md#session-ownership)区分 Codex 所属主机权威和 Chat / Work 安装实例内管理记录。[编辑](subsystems/board-edits.zh.md)和[恢复](subsystems/recovery.zh.md)记录这些来源与看板持久状态之间的时序约束。实现入口见[源码导航](../src/README.zh.md)，现场结论见[验收入口](../acceptance/README.md)。

Codex 本机生命周期观察把终止事实与中断归因分开核对。当前轮次身份、原生顺序和读回能够确认终止时，缺少终止时间或归因仍进入已阻塞，并沿用统一的搁置与归档资格。只有事实无法核实时才进入恢复区，人工决定保留到经核实的新执行阶段接管。

Chat 和 Work 以安装内账本承载管理。显式同步与[窗口被动观察](subsystems/session-board.zh.md#client-data)共用身份核对，目录与决定分开提交。目录能跨重启保留，执行资格须在当前访问重验。[恢复边界](product-principles.zh.md#connectivity-and-recovery)
