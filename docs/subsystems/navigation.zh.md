# 原生导航与布局契约

[English](navigation.md) | 中文

## 窗口、挂载和导航

同一窗口可以替换原生节点而继续持有当前功能挂载，也可以在旧异步请求尚未返回时开始新一代挂载。窗口宿主拥有路由、浮层与焦点，扩展只拥有自己的内容。每次挂载拥有自己的抽屉、浮层及拆除动作。关闭回调可能打开继任页面，旧挂载只清理自己的资源。迟到回执只能结束发起它的调用，避免旧页面干扰当前交互。[窗口宿主](../../src/runtime/host.ts) · [导航验收](../../acceptance/navigation-layout-native-20261208.zh.md)

每次展开复用同一看板，重新申请[导航标识](../../src/runtime/navigation-access.ts)。收起立即退订，迟到的打开回执不能进入下一次展开。焦点从看板自己的 Shadow DOM 记录，避免内部焦点变化被宿主重定向。收起后仍接收数据和断线通知，留到重新显示时才重排卡片。核对中的卡片会轮换，列高可能暂时不足以滚动。[布局](../../src/ui/layout.ts)保留原阅读位置，直到这些会话核对完毕。用户另行滚动或重置时放弃旧位置。[抽屉复验](../../acceptance/native-drawer.zh.md)

[交互决策](../../src/navigation/interaction.ts)供宿主、模式菜单和命令共用。调用方在执行前读取当前界面、编辑和弹层状态。一次输入只交给返回的处理层，界面变化后不再用同一次输入重算。模式与挂载仍由调用方管理。[决策回归](../../src/navigation/interaction.test.ts)

原生 Composer 可先于增强界面注册窗口捕获监听。`inert` 不能约束它。看板占用 Esc 时，[窗口分发器](../../src/runtime/interactions.ts)使用原生 Escape 边界，直到放键或失焦才解除本次按键的保护。原生行内编辑和弹层继续处理各自的退出，增强层在改变界面前截停自己消费的输入。

原生模式菜单可挂在侧栏外。自定义快捷键还可绕过菜单直接执行命令。主会话或看板路由首次接入时为当前文档建立一组[命令守卫](../../src/extensions/desktop/mode-commands.ts)。它们经可取消的同步 DOM 事件向界面宿主查询许可，在原生命令可用时生效。宿主退役时统一注销，避免每次展开叠加。窗口退出或连接撤销仍须释放已失效的界面。[宿主回归](../../acceptance/verify-host-mount.mjs)

宿主输入框在尺寸变化时会主动获取焦点。宿主按看板实际覆盖的区域暂停原生交互，在原生会话重新可用时交还焦点管理。[焦点回归](../../acceptance/verify-host-mount.mjs)

## 请求受理与页面就绪

宿主接受导航时，页面可能还在加载或仍处于临时草稿路由。展示结果需要当前会话身份的独立确认。首条消息产生的正式会话接续同一浮层。看板归档当前会话时，只保护该写入引起的原生回首页，其他导航仍须交还页面控制权。[路由适配](../../src/extensions/desktop/conversation-route.ts) · [公开契约](../../src/navigation/contract.ts)

看板发起的原生新建可以在导航回执返回前改变官方模式。窗口从提交新建到浮窗接管期间沿用[交互许可](../../src/runtime/host.ts)保护当前界面。观察到的原生变化只更新底下的官方选项，选择 Enhancer 的状态保持到用户主动退出。新建浮窗沿用本次看板导航的草稿和首发回执，临时 ID 变成正式 ID 时保留原有的专注与关闭操作。[原生新建与首发读回](../../acceptance/live/sidebar/native-navigation.mjs)

Work 和 Work 跳转前重新核对当前窗口的目录身份和项目。原生页面会在项目 ID 后补上名称。仅替换名称时，完整项目 ID、会话 ID 和查询参数都未改变，原浮窗继续跟随该页。缺少客户端资料时等待原生页面加载，不主动查云端。[云端看板导航](../../src/extensions/desktop/cloud.ts) · [项目路径回归](../../src/extensions/desktop/conversation-route.test.ts)

打开本次连接已核实的 Codex 会话时，若后台正在复核，[服务](../../src/extensions/service.ts)可以等这条会话的结果，再按原账号访问、原连接和活动目录核对资格。关闭浮窗会取消本次[导航尝试](../../src/runtime/preload.ts)，复核继续。归档登记和提交也等待同一会话正在进行的复核，然后校验原连接、版本与可见输入。执行读回失败但身份、权限和活动目录有效时，恢复区可单独提供归档。[交错回归](../../src/extensions/discovery.test.ts)

[窗口服务](../../src/runtime/preload.ts)将卡片与新建浮窗绑定到打开它的 Codex 连接代次或 Work / Work 工作区访问。新建时还没有卡片 ID，由[新建服务](../../src/extensions/service.ts)传递已核对的连接。断线关窗后把焦点交回看板的刷新按钮。原生内容仍由客户端持有，关窗不清理编辑器。

Codex 的 `thread/read` 可读到归档记录。普通打开须再按 ID 核对宿主活动目录，并在导航前确认资格和连接仍有效。外部归档经当前宿主目录确认后可从历史读取和恢复。缺少先前归档位置的证据时，恢复沿用原生位置。[宿主导航与归档](../../src/extensions/service.ts)

云端会话的导航回执可能早于页面显示。即使路由已使用正式 ID，主页面的输入框也可能保留本地草稿 ID。[主会话观察](../../src/extensions/desktop/main-conversation.ts)通过客户端映射核对当前主区域的唯一标记。浮窗和侧栏据此识别目标，隐藏页、右侧面板和未确认的映射不能证明页面就绪。轮次仍须按[看板契约](session-board.zh.md#client-data)独立核对。[切换回归](../../acceptance/verify-host-mount.mjs)
