# 原生侧栏与会话布局盘点

## 基线

盘点以 `39b3fb97` 为基线。副本和原地 Loader 通过 Electron preload 启动窗口宿主；官方窗口接入通过 CDP 安装 IPC shim 后执行同一份 preload。官方接入会核对看板入口，Linux 登录前没有工作区属于允许的等待状态。替换同文档 preload 会先停止原实例。Composer 编辑器另有按平台和归档摘要绑定的适配。[宿主入口](../src/runtime/preload.ts) · [官方连接](../src/installer/official/board.ts) · Composer 安装器（`90495545:src/installer/todo-native.ts`）

| 能力 | 现有实现及边界 | 原生依赖、适配方式及限制 | 原有证据 |
| --- | --- | --- | --- |
| 导航栏与入口 | `ExtensionApi.ui.registerSidebarItem` 是已有公开契约，负责登记入口和注销；窗口宿主负责按钮创建、激活、删除与自动打开 | 优先在可见的带文本 destination 行后插按钮，折叠时改用 navigation rail；类名和图标样式借自同区域。没有按构建登记这些原生标记 | [登记和官方状态测试](../src/installer/official/launch.test.ts) · [行和轨道切换夹具](verify-host-mount.mjs) |
| 原生分区和会话行 | `desktopWorld` 的枚举命令负责读取和移动分区；公开看板操作只收发语义数据。任务侧栏还直接编写用于遮蔽原生分区的 CSS，边界跨到了功能层 | 通过 Webpack loader、模块原文标记、私有 scope 和导出读写原生分区。按运行时唯一候选发现，导出别名仍可能变；合法分区标签及有会话行的区块通过 DOM 标记区分 | [桌面命令测试](../src/extensions/desktop/world.test.ts) · [侧栏现场回执](task-sidebar.zh.md) |
| 看板与原生页面切换 | 入口切换独立看板；任务侧栏的展开打开宽看板，收起返回并还焦。捕获原生入口点击和宽看板路由变化时关闭 | 面板挂在 `body`，基于原生 workspace 和侧栏边界定位。宽看板隐藏侧栏并对背景加 inert，释放时回收；路由归属依赖私有 Router 的订阅，原生导航仍负责真正换页 | [窗口挂载夹具](verify-host-mount.mjs) · [路由单测](../src/extensions/desktop/conversation-route.test.ts) |
| 会话打开、关闭和返回 | 看板操作使用带 host 的线程身份；`OpenConversation` 为内部接口，等到原生内容可见才完成浮层打开。关闭还焦至原卡片，路由换走关闭窗口所有的浮层 | 普通导航优先点击精确匹配的 native row，否则走 `/local/<thread-id>` 及 `hostId`。Router 和 scope 取自 Fiber。用可见 timeline/composer、路由归属和请求结果共同核对；找不到内容会超时 | [路由单测](../src/extensions/desktop/conversation-route.test.ts) · [焦点和浮层夹具](verify-host-mount.mjs) |
| 当前主会话 | 窗口级 `MainConversation` 数据模型，preload 注册观察；任务 UI 读 Enhancer 自己的中转属性 | scope 账号观察、Router 订阅、可见 active main timeline 和 host Fiber 共同确认；骨架、隐藏页、右侧会话和换账号时应清空。标记变化不单独代表当前身份 | [主会话跟踪测试](../src/extensions/desktop/main-conversation.test.ts) · [项目跟随测试](../src/extensions/desktop/sidebar-scope.test.ts) |
| 会话标题栏与布局 | 浮层可展开回原生布局并缩回，复用现有窗口、输入框和滚动区；标题动作由看板拥有。摘要、弹出菜单偏移和滚动补偿留在浮层实现 | workspace、active page、main surface、titlebar、slot、timeline 和右侧 panel 标记决定布局。它是浮层专用的几何与焦点处理；盘点未发现独立消费者 | [裁切、标题操作、摘要和滚动夹具](verify-host-mount.mjs) |
| 任务侧栏挂载、隐藏和恢复 | `host.ts` 把 Vue 的 Shadow DOM 容器放到 sidebar scroll；`tasks.ts` 注册全局样式并由 UI 设置标记来隐藏原生任务区。展开看板时保留 Vue 实例 | 依赖有可见矩形的 scroll 标记、分区 heading 和 thread row。找不到时等待，现有实现也会保留先前容器。仍缺独立的放置、遮蔽、失败和资源所有权契约 | [侧栏回执](task-sidebar.zh.md) · [替换 scroll 后保留根节点的夹具](verify-host-mount.mjs) |
| 重新渲染及释放 | 窗口级 MutationObserver 和 resize 重算位置；同文档替换由 preload 停旧再起新。停止时关闭页面、断观察、释放 Vue 及原生区样式 | 路由与主会话监听借 DOM anchor 和结束事件跨隔离世界；宿主组件重建只重投 Enhancer 自有节点。无正式协议保证窗口只替换目标区域，统计单代资源仍需现场补验 | [窗口挂载夹具](verify-host-mount.mjs) · [窗口重入回执](board-ownership-20261202.zh.md) |

## 本轮取舍

优先迁移任务侧栏放置与原生分区遮蔽。该功能有独立资源生命周期，且当前 Vue 入口直接包含原生 CSS。导航、会话定位和主会话身份作为已发生的真实交互一并验收。公开表面以任务视图的挂载和切换需要为限。会话浮层几何、标题栏、摘要和 Router 的封装维持各自边界。构建阶段先核对各角色的 AST 和原文，再以现场窗口验证挂载结构与生命周期。
