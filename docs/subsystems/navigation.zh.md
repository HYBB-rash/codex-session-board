# 原生导航与布局契约

[English](navigation.md) | 中文

## 窗口和挂载归属

[公开类型](../../src/navigation/contract.ts)面向增强版原生窗口中的扩展页面。每个窗口拥有独立的宿主实例，每次挂载获得新的 `NavigationLayout`。宿主负责路由订阅、原生容器识别、页面放置、浮层和焦点。功能仅在自己拥有的容器里创建内容，并由挂载回调返回清理函数。窗口关闭、preload 被替换或挂载页离开时，宿主释放该代资源。重复清理安全。原生容器在同一页面内重渲染时，宿主重新定位现有内容。

`signal` 在挂载结束时中止。离开旧目标用 `target-changed`，主动关闭页面或卸载用 `closed`。迟到的导航回执只能结束原调用，无法恢复已释放的布局或焦点。

## 导航

`navigation.open` 用核对过的账号、宿主和线程身份打开本机或远端 App Server 会话。`opened` 表示宿主接受了导航。显示结果用 `status` 或订阅确认。`status` 比较当前页面的会话身份，观察未就绪时返回 `unavailable`。云端卡片沿用云端账号和项目操作确认，再把打开后的会话交给同一浮层。卡片打开期间关闭浮层，会立即结束这次等待。App 在派发云端导航前核对这次打开所属的浮层。云端卡片请求在 15 秒内未返回时，关闭浮层并允许重试。

`subscribe` 同步提供当前快照，可能暂为 `unavailable`。订阅已结束的实例会同步得到 `end`。后续回调可以同步重入，解绑可在回调内调用并阻止后续交付。`native-navigation` 表示挂载未发起、也未保护的路由变化。宽看板因此退出，窄看板维持原有关闭规则。`draft-submitted` 表示原生首条消息推动了新会话，可先经过暂态再得到正式线程。`protectArchive` 在宽看板归档当前目标时保护宿主自动返回主页，包括 Codex、Chat 和 Work 会话。返回的函数释放该次保护。

## 布局

`openConversation` 支持已知卡片目标，也支持启动普通新会话或 TODO 的原生输入页。原生内容就绪即可显示，宿主一并释放加载面板和它的入场动画。`unavailable` 表示当前无法提供浮层区域或已有独占浮层。远程目标需要登记时返回 `registration`。其他宿主操作错误由调用方处理。`setConversationExpanded` 在受确认的当前会话中切换浮层和全幅，并返回操作是否生效。宽看板的 `collapse` 恢复原生侧栏位置。用户主动关闭浮层或打开失败需要退回时，适配器调用功能提供的 `restoreFocus`，默认把焦点还给仍连接的触发按钮或重建后的同一卡片。页面失效时释放浮层，焦点交给原生目标。

[宿主](../../src/runtime/host.ts)与[路由适配](../../src/extensions/desktop/conversation-route.ts)负责原生节点、路由状态和窗口间接入。看板使用[功能绑定](../../src/runtime/board/navigation.ts)。账号与卡片权限仍由看板服务确认。

## 功能接入

将挂载得到的 `layout.navigation` 传给 [followConversation](../../src/navigation/examples/follow-conversation.ts)。示例只读会话身份，切换时替换资源，在原生导航、挂载结束或主动停止时释放资源。资源持有函数及其清理函数由调用方提供，并正常返回。

```ts
const stop = followConversation(layout.navigation, acquireConversationResource);
// Return stop as the feature disposer.
```
