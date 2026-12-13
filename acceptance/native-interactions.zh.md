# 会话浮窗与三模式验收矩阵

三阶段合入结果见[原生三模式联合验收](native-integration.zh.md)。下文保留各次受验版本的观察。

三模式合入后的键盘、编辑和执行中轮次见[窗口交互与执行连续性](interaction-boundary.zh.md)。下文保留各受验版本的结果。

2026 年 12 月 13 日从本地 `main` 的 `75c0d0f19f9bb8146332b068c62074e2576c1016` 开始。按[交互连续性](../docs/product-principles.zh.md#7-交互连续性)核对。受验提交 `d89ee081` 已包含 4B 的断线关窗和恢复资格检查，UI1 和 UI2 合入的是验收用例。原生三模式入口和新抽屉尚未合入，三模式联合验收未通过。

## 新建与首轮复验

2026 年 12 月 13 日，在 `90633777` 的隔离副本使用看板「新建会话」和本机 Codex。早期接入将新建触发的官方模式更新解释成离开 Enhancer，曾在浮窗出现前收起看板。[当前用例](live/sidebar/native-navigation.mjs)核对空白和已输入未发送两个时点，两次刷新均未增加活动或恢复项。首发后会话 `01a26eeb-a6d0-7b72-a306-ebdd18d4383a` 对应执行中轮次 `01a26eeb-a70a-7ba1-b7d8-3f1323ecc071`，仅新增一张卡。放行回复后原看板和浮窗仍在。

本次使用官方 `26.1209.21633-1`、真实 App Server、合成管理账号和回环模型。直接以合成管理账号发送曾被原生客户端拒绝，沿用原脚本在发送前恢复副本的离线测试身份，正式路由出现后重新提供同一合成账号读回。该过程不覆盖登录后的账号切换。以下为接入前的验收记录。

## 真实窗口

Fedora 45 x86_64，官方 RPM `26.1209.21633-1` 经 `rpm -V chatgpt` 核对。增强副本运行真实 Desktop、原生编辑器和 App Server。账号和模型回复由夹具提供。每场使用空白家目录、独立 Xvfb 和仅回环网络。原生菜单显示的 ChatGPT Work 是界面选项，本次执行的会话来源为本机 Codex。

### 三种模式的六个方向

[增强模式用例](live/sidebar/native-modes.mjs)在首次侧栏断言失败。ChatGPT Work 中仍有 `#sidebar-view`，任务分区可见，Recents 被隐藏。下表的未验表示未能在三模式入口中执行该方向。[官方两项对照](native-modes.zh.md)与旧看板的浮窗证据单列。

| 从哪个模式出发 | 到 Codex | 到 ChatGPT | 到 Enhancer |
| --- | --- | --- | --- |
| Codex | 同模式 | 未验。原版 Enter 可回到 ChatGPT Work | 未验 |
| ChatGPT | 未验。原版鼠标可切入 Codex | 同模式 | 未验 |
| Enhancer | 未验 | 未验 | 同模式 |

[旧按钮的鼠标开合](native-drawer.zh.md)在三种窗口尺寸下均能冻结底层输入，外部点击不关闭看板。在 1024 × 700、1440 × 920 和 1180 × 800 下，文件通知各自只送达一次，同场监听 ID 未变，原轮次正常完成。新拉手、模式重入后默认收起、三模式互切时的观察数量仍需复验。

### 按会话来源核对

| 来源 | 原生导航与草稿 | 执行、断线与恢复 |
| --- | --- | --- |
| Codex 本机 | [旧看板导航](live/sidebar/native-navigation.mjs)核对正式会话、草稿首发接续同一浮窗和原生主动换页。重复关窗保留输入 | 下述轮次贯穿开合，原生回执确认完成 |
| Codex SSH | 真实远端浮窗、专注、断线还焦和原生输入未验。模拟见下 | [回环 SSH](work-4b-recovery.zh.md#两条真实会话与受控回执)六组检查通过，单条读取失败期间另一条可编辑 |
| Remote Control | 未验配对窗口、断线和重连。不能从目录读回推断可写或可打开原生只读浮窗 | [4B 目录交错](work-4b-recovery.zh.md)为模拟 |
| Chat | 未验登录后打开、草稿和离线返回 | 未验真实执行连续性 |
| Work | [原生项目导航](cloud-client-probe-20261212.zh.md)有历史读回，未验本版浮窗与草稿 | 未验真实执行连续性 |

### 六次开合

[用例](live/sidebar/native-interactions.mjs)随 `0827823e` 合入，`922865d1` 增加点击命中与导航失败诊断。视口 960 × 800，线程 `01a26b9f-aaf2-73e1-8b1d-1df2052834a6`，第二轮 `01a26b9f-adbe-79d0-a44b-b9e1a25003f6`。进入前与离开后，窗口 `thread/turns/list` 均返回原轮次执行中。放行回环回复后同轮完成，看板回到待审阅。原生输入仍在，模型请求未包含该输入。

每轮从卡片进入专注。两轮用原生命令菜单验证第一下 Escape 仅关菜单，第二下退出专注，第三下关闭浮窗。其余四轮退出专注后各两次点击标题栏关闭按钮和浮窗外遮罩。每次返回均核对搜索词、优先级排序、横向偏移 28 像素及卡片焦点。打开时恰有一份遮罩、标题栏操作组和会话路由锚点。关窗后均归零，看板锚点仍为一。收回后看板锚点归零。未测长期内存占用。

独立启用 `MODE_SHORTCUT_LIVE=1`，给原生命令分配 `Ctrl+Alt+Shift+M`。专注中鼠标、Enter、命令菜单和快捷键均未改变模式，关窗后可切换并返回。标准场景中，从看板新建并发送后，保留同一浮窗和看板。主动转到 New Chat 后两者退出，焦点留在原生页面。

在 `d89ee081` 上，分配快捷键的脚本通过上述锁定与解锁检查，后续归档回首页超时，整场退出 1。标准场景退出 0。仅在超时后附加读回的两次隔离复验一过一败。失败时仍是原看板和原会话路由，服务返回卡片 `01a26ba1-5b32-7f03-b7df-e3082bccda07` 为 `review`、`canArchive: true`，归档列表中没有该会话。未证明由模式切换引起。另在 `0827823e` 第五次打开曾等待标题栏超时，追踪点击的 18 轮未复现。

### 未保存编辑与抽屉反例

`86d2ba30` 增加独立编辑用例。复验线程 `01a26ba0-19f7-7521-a6de-2e4430dcda4f` 打开浮窗后、进入专注后各按一次已分配的切换快捷键，均保持 ChatGPT Work。两次 Escape 分别退出专注、关闭浮窗。打开备注编辑器后，点击底层收回按钮的位置仍保留编辑框和文字。取消按钮和 Escape 各自只取消本次编辑，原记录保持第 1 版。

第三次编辑时，保存前按同一快捷键已切到 Codex。文字仍在，随后显式保存读回第 2 版。用例按保存前观察到的模式判定失败。[原生命令守卫](../src/extensions/desktop/mode-commands.ts)检查浮窗遮罩，单独打开的备注编辑器在看板的 Shadow DOM 中，没有该遮罩。

同一构建复跑[增强模式](native-modes.zh.md#增强入口的切换前对照)和[抽屉契约](native-drawer.zh.md#重新展开与键盘反例)，均退出 1。Work 仍显示任务分区，未走到六个切换方向。收回看板再展开，横向偏移从 48 像素回到零，帮助区和焦点丢失。覆盖期间 Ctrl+K 仍打开原生搜索。没有浮窗时，连续两次 Escape 均未收起看板，第二次后原生轮次 `01a26b9f-d66f-7760-84da-09487c53b65e` 变为 `interrupted`，出现一次 `turn/interrupt`。仅在隔离副本复验。

## 模拟回归

[Electron 断线用例](preload-disconnect-fixture.cjs)加载生产 preload、看板服务和界面。主机目录、连接通知、路由回执和文本框由夹具提供。沿用既有兼容配置，未模拟宿主账本的写入授权。`bebc610d` 初验 23 项有 4 项失败。SSH 卡片消失后，浮窗与专注均未退出，看板仍无法交互。[4B 修复](work-4b-recovery.zh.md#断线时的窗口与订阅) `4bf9e306` 合入后原 23 项通过。`d89ee081` 增补导航回执尚未返回时的断线，31 项全部通过。

- 普通浮窗、专注和打开过程中断线，旧卡再次打开均被拒绝。原看板的刷新按钮收到焦点，已输入的模拟文本保持原样。SSH 断线未关闭本机同 ID 浮窗。先打开同 ID 本机会话再放行旧 SSH 回执，仍是同一本机浮窗。
- [4B 恢复资格](work-4b-recovery.zh.md) `cde3d92c` 在独立 SSH 及配对路由的轮次读取失败时阻止打开和发送。只按已核实能力降级，未据此开放原生只读。附件、输入法状态、真实远控及离线时的云端浮窗仍未验。
- [重入夹具](preload-reentry-fixture.cjs) 89 项通过，覆盖完整界面拆除和重新挂载。真实桌面生命周期证据另见[窗口运行时](runtime-isolation.zh.md)。

- [宿主夹具](verify-host-mount.mjs) `d7ab187f` 使用 Chrome 和合成 Desktop 外壳。浮窗或专注中再次打开会话、操作底层看板开关或触发模式菜单均未生效。内部菜单、输入法组合和按键重复不会多退一层。六轮均保留卡片焦点、纵向偏移 135 像素与原生输入，路由订阅数从一增至二再回到一，收回后归零。
- [看板回归](board-interaction.test.mjs)核对离线后按账号恢复备注草稿、恢复区隐藏写入口及 Remote Control 只读重试。[路由回归](../src/extensions/desktop/conversation-route.test.ts)覆盖主机身份、Chat 和 Work 草稿映射及迟到导航。上述结果不能证明远程原生输入仍在或所有原生写入口均已封锁。
- [4B 客户端回归](work-4b-recovery.zh.md#chat-和-work-的恢复边界)确认重连后 Chat 可先恢复，缺详情的 Work 仍在恢复区。主机快照和单条重验的结论仅适用于各自的访问代次。

## 复验

`d89ee081` 的构建、类型检查、lint、文档同步、宿主夹具、301 项定向测试和 50 项看板回归通过。云端探针在隔离窗口注入目录与缓存，拒绝已失效的访问，没有发起额外查询。不能据此认定已登录的 Chat 和 Work 可完成导航或发送。

实测日志在独立工作树的 `state/ui3/`，`d89ee081/` 保存命令、退出码、断线和重入回执。相邻的 `d89ee081-overlay.log`、`d89ee081-edit.log`、`d89ee081-standard.log` 和 `d89ee081-shortcuts.log` 记录各场窗口操作。归档超时的额外读回见 `d89ee081-probe2.log`，早期标题栏超时见 `0827823e-native.log`。

```bash
npm run build
npm run typecheck
npm run lint
npm --prefix .agents/doc-sync run doc-sync
node acceptance/verify-host-mount.mjs
node --test acceptance/board-interaction.test.mjs
node --test dist/extensions/desktop/*.test.js dist/extensions/discovery.test.js \
  dist/runtime/{navigation-access,requests}.test.js \
  dist/runtime/board/{broker,file-watches,todo-composer,cloud-catalog-refresh}.test.js \
  dist/runtime/board/authority/{cloud-client-board,cloud-ledger}.test.js acceptance/session-directory.test.mjs
node node_modules/electron/install.js
xvfb-run -a node_modules/.bin/electron acceptance/verify-preload-reentry.cjs "$(mktemp -d)"
xvfb-run -a node_modules/.bin/electron acceptance/verify-preload-reentry.cjs "$(mktemp -d)" --disconnect
bash acceptance/live/run-cross-route.sh
bash acceptance/live/cloud-probe.sh
bash acceptance/live/sidebar/run-native-drawer.sh

run_interactions() {
    timeout 140s bwrap --unshare-all --die-with-parent --new-session --clearenv \
        --ro-bind /usr /usr --ro-bind /etc /etc --symlink usr/bin /bin --symlink usr/lib64 /lib64 \
        --symlink usr/lib /lib --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /home \
        --dir /tmp/test-home --dir /var/tmp --dir /var/cache --setenv PATH /tmp/test-node:/usr/bin:/bin \
        --ro-bind "$(realpath "$(command -v node)")" /tmp/test-node/node --setenv LANG C.UTF-8 \
        --ro-bind /usr/lib/chatgpt /tmp/codex-original --ro-bind "$PWD/dist" /tmp/sidebar-runtime \
        --ro-bind "$PWD/acceptance/live" /tmp/sidebar-suite --setenv "$1" "${2:-1}" \
        --chdir /tmp/test-home /usr/bin/bash /tmp/sidebar-suite/sidebar/run-native-sidebar.sh \
        "$(rpm -q --qf '%{VERSION}' chatgpt)" 1 1
}
run_interactions UI3_LIVE
run_interactions UI3_LIVE 0
run_interactions MODE_SHORTCUT_LIVE
run_interactions UI3_LIVE edit
bash acceptance/live/sidebar/run-enhanced-modes.sh
bash acceptance/live/sidebar/run-native-drawer.sh --contract
```
