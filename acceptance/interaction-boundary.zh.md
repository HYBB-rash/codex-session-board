# 窗口交互与 Agent 执行连续性

2026 年 12 月 13 日，基线 `45eb933e`，三模式合入点 `66fdddc7`，侧栏菜单长按修复 `024497da`。按[交互连续性](../docs/product-principles.zh.md#7-交互连续性)和[窗口契约](../docs/subsystems/navigation.zh.md)复验。本机 Codex 在三份官方 Desktop 上都通过了增强层操作和原生主动停止两组检查。

## 从原生窗口复现

- `45eb933e` 上，看板覆盖期间 Ctrl+K 打开底层搜索。轮次 `01a26ec8-bb19-7183-90cc-9a6ba15a0533` 两次 Escape 后看板均未收起，轮次先 `inProgress` 后 `interrupted`，App Server 记录一次 `turn/interrupt`。
- 窗口与文档的捕获、冒泡记录显示，原生 Composer 的窗口捕获监听可先于增强界面执行。停用底层 DOM 仍能触发停止确认。搜索走窗口冒泡路径。给切换模式命令绑定 Ctrl+Alt+Shift+M 后，原生菜单未打开也能从 ChatGPT Work 切到 Codex，绕过未保存备注。
- 专注模式里编辑历史消息时，旧捕获监听先退出专注，原生编辑器仍显示 Cancel 和 Send。三模式接入后还发现抽屉收起时，侧栏项目菜单消失后的 Escape 重复输入能触发停止确认。再按一次，轮次 `01a26ef1-7466-7861-b0d6-46447fc05e15` 被中断。

[交互决策](../src/navigation/interaction.ts)通过 `decideInteraction(state, action)` 读取当前界面、编辑和弹层状态，返回处理层 `owner` 与操作许可 `allowed`。[窗口分发](../src/runtime/interactions.ts)在执行动作前确定本次输入归属，借助官方 Escape 边界阻止重复按键穿透，直到放键或窗口失焦。原生编辑器和菜单各自处理退出。[命令守卫](../src/extensions/desktop/mode-commands.ts)让直接命令与菜单、鼠标入口查询同一许可。模式状态与具体动作由窗口宿主管理。

## 持续执行与主动停止对照

Fedora 45 x86_64，`26.1209.21633-1` 用 `rpm -V chatgpt` 核对，其余两份用 `rpm -Kv` 和[登记指纹](../src/installer/official-rpm.ts)核对。每场用空白家目录、独立 Xvfb、仅回环网络和官方副本。Desktop、原生 Composer、App Server 均实际运行，夹具提供测试身份并控制模型回复时机。

[键盘场景](live/sidebar/native-drawer.mjs)先建立会话，再让下一轮等待模型回复。分别在侧栏菜单和看板按下 Escape、发送两次重复按键并放开。每次返回原生界面后另按一次 Escape，`thread/turns/list` 仍读到同一个执行中轮次。放行回复后该轮完成。按会话核对 App Server 回执，均有两次 `turn/start` 和零次 `turn/interrupt`，启动次数包含准备轮次。另建会话只在官方界面连按两次 Escape，第一下仍在执行，第二下停止，各有一次成功的 `turn/interrupt`。

| 官方 RPM | 增强层操作后 `completed` 的轮次 | 原生主动停止后 `interrupted` 的轮次 |
| --- | --- | --- |
| `26.1209.21633-1` | `01a26ef3-8ff1-7ff1-9da7-53577d364cbd` | `01a26ef3-c1c3-7443-9f0a-00c9d68ac409` |
| `26.1209.22210-1` | `01a26ef3-9096-77b1-bfd1-f2a1d0eaf488` | `01a26ef3-c258-7a22-ae73-a16790e7d7b2` |
| `26.1209.32027-1` | `01a26ef3-905f-7ad2-a5a6-a50f8ea39de0` | `01a26ef3-bfd1-7852-80be-fade8b6e27c9` |

Ctrl+K 在看板打开前、覆盖时和收起后能否打开原生搜索，依次为能、不能、能。看板搜索框内复制粘贴得到 `PreparePrepare`。Ctrl+Enter、Ctrl+N 和 Ctrl+B 后焦点仍在框内，原生草稿和会话未变。

## 三模式、编辑与生命周期

- [三模式](live/sidebar/native-modes.mjs)核对六个切换方向。[抽屉](live/sidebar/native-drawer.mjs)核对三种窗口尺寸、还焦、阅读位置和模式重入。[会话浮窗](live/sidebar/native-interactions.mjs)往返六次，轮次 `01a26ef6-9bf9-7373-8f19-1605052d3f32` 完成，未发送输入保留，含准备共两次启动、零次中断。
- [编辑场景](live/sidebar/native-interactions.mjs)通过 CDP 组合输入并提交「等待输入」，侧栏编辑期间模式按钮、快捷键和展开入口均无法绕过。专注时首次 Escape 只取消原生历史编辑，后续分别退出专注和浮窗。备注取消或 Escape 后仍为版本 1。仅在测试副本挂起并拒绝一次目标备注的发布，保存中重复提交、取消、收起和切模式均未绕过，失败后保留原文。恢复写入并重试后读回版本 2。全场一次准备轮次、零次中断。
- [浏览器编辑回归](board-interaction.test.mjs)覆盖断线撤销、恢复草稿和旧回执晚于新保存到达。[窗口重入](verify-preload-reentry.cjs)连续挂卸 20 次，挂载时 `keydown` 和 `keyup` 各一个监听，三类许可事件各一个监听，卸载后计数归零。[官方窗口](live/sidebar/native-sidebar-windows.mjs)关闭时命令标记和 Escape 边界均释放，重开和重载后只见一组命令。[运行时重载](live/sidebar/native-runtime.mjs)五代文档各有一个文件监听。
- `21633` 的 [navigation 和 shortcut](live/sidebar/native-navigation.mjs) 均按原断言通过。新建和未发送草稿没有新增卡片，首发只新增一张。`66fdddc7` 一次等待 `archive-fallback` 超时，[早期记录](native-interactions.zh.md)也出现过。复跑及三份 RPM 上五次附加诊断均回到草稿路由并保留原看板，尚未确认此前超时原因。
- `024497da` 在 `32027` 上两次从 ChatGPT Work 重入，纵向偏移实测为 0 和 44，期望 135。两次在此之前都已确认 Escape 收起抽屉，原轮次执行中且零次中断。保留同一断言的两次诊断均读到 135。另在隔离副本试验 C 线的隐藏期间暂停渲染、四张卡齐备后测量，两次均读到 135。试验结果与该提交分列，仍需按 C 线最终版本复验。[抽屉验收](native-drawer.zh.md)记录此前的滚动恢复检查。

## 复验入口与范围

```sh
npm run typecheck
npm run lint
npm run build
npm test
node --test acceptance/*.test.mjs
for scenario in keyboard edit overlay modes contract navigation shortcut; do
    bash acceptance/live/sidebar/run-native-integration.sh "$scenario" || exit 1
done
```

`024497da` 的生产测试通过 776 项，跳过两项 macOS 和一项 Windows 测试。验收测试通过 104 项，含[宿主事件回归](window-interaction.test.mjs)。Electron 重入和断线分场分别通过 131 和 34 项检查。工作树 `state/boundary/` 中 `baseline*`、`history2.log` 和 `menu-first-keyboard.log` 保存反例，`picker-*-keyboard.log` 对应上表，`latest-*`、`merged-runtime.log` 和 `final-*` 保存复验与自动检查。`latest-32027-contract.log`、`retry-32027-contract.log` 记录两次滚动偏差，`diagnose-scroll-*`、`scroll-fix-*` 记录附加诊断和联合试验。

三模式使用合成管理账号，由本机离线测试身份发送消息。仍需联合复验真实登录的 Chat 和 Work、SSH 与 Remote Control 断线重连、其他桌面平台及系统输入法候选窗。这里的结果只覆盖上述交互，整包发布仍按[发布门槛](release-gate.md)判断。

## 提交索引

| 范围 | 提交 |
| --- | --- |
| 公共决策和契约 | `8a043c68`、`a09b9634` |
| 窗口分发、命令和鼠标许可 | `82e6afe7`、`21854c37`、`b3c64fe7` |
| 桌面保存确认、失败与撤销 | `44254080`、`30d3e0dd` |
| 原生执行对照、侧栏编辑和窗口重入 | `f4bd6e91`、`27fdfbf6`、`56689cde` |
| 放键、剪贴板、写入失败和侧栏长按 | `f740c012`、`fb3e0340`、`024497da` |
