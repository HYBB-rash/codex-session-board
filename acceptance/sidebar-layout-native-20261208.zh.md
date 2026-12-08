# 原生侧栏与会话布局试点验收

## 交付和受验版本

2026 年 12 月 8 日，以 `dadf5dcf` 干净构建 Enhancer `0.4.83`。验收用 Linux 归档中的运行时，由副本安装器加载进两份官方 Linux x64 DEB 解出的 Codex Desktop。两次均使用临时桌面数据、合成的本机账号身份、独立 Xvfb 和只开放回环的网络命名空间。真实原生页面与 App Server 参与运行。模型请求发给隔离回环服务，生成没有外部依赖的固定回复。发行包来源和索引见[构建差异回执](sidebar-layout-builds-20261208.zh.md)，能力和旧测试见[初始盘点](sidebar-layout-inventory-20261208.zh.md)。

本次把生产任务侧栏迁移到独立的[挂载契约](../src/sidebar/contract.ts)。适配层负责按构建识别侧栏、放置自有容器、暂停和恢复、原生分区显隐及释放。Vue 功能层提交显隐意图，用语义化的主会话数据渲染高亮。会话浮层、导航和账号路径以原有交互作为回归对象。

| 构建 | 候选运行时 | 原始记录 | 退出 |
| --- | --- | --- | ---: |
| 官方 `26.1201.41126`，Chromium `158.0.8127.108` | Linux x64 `0.4.83` | `state/acceptance/sidebar-layout-20261208/live-41126-candidate-0483-release.log` | 0 |
| 官方 `26.1123.101703`，Chromium `158.0.8127.89` | Linux x64 `0.4.83` | `state/acceptance/sidebar-layout-20261208/live-101703-candidate-0483-release.log` | 0 |

`candidates/0.4.83/candidate.json` 位于同一生成目录。Linux 归档 SHA-256 为 `79d1816bc1e8f11b6fcfe27c63e9cfec66bddefa8a69b519dbe80dc93b7ac8c3`，macOS arm64 归档为 `d97db8c12cb98a90d6101068ff2a28e11ff7636fd3866a856166f9dc9b30f7b1`。清单列出两份归档的内容、排除项、摘要与运行文件完整性检查。复验范围是 Linux 副本模式。macOS 只有候选打包证据，正式发布仍适用[发布门槛](release-gate.md)。

## 真实窗体验收

| 场景 | 两份构建共同观察到的结果 |
| --- | --- |
| 首次打开和返回 | 原生侧栏显示看板入口，点开生产看板，再点原入口，原生页面恢复 |
| 普通会话 | 原生输入框发送两条不同的新会话。两个不同线程各收到一次成功的 `turn/start`，回环模型收到相应原文，两条原生时间线都显示回复 |
| 目标导航和上下文 | 先进入第二条会话，再点第一条任务行。可见主时间线、任务行高亮、发布的线程及 `local` 宿主一致，账号指纹符合隔离测试身份 |
| 原生输入和任务视图 | 切换「原生分区」与「按状态浏览」，Recents 按预期显隐。展开和收起宽看板后仍使用同一个 ProseMirror 节点，未发送草稿全文保留，焦点回到侧栏展开按钮 |
| 看板与会话浮层 | 展开未归列组，从实际可以获得焦点的卡片打开第二条会话。核对原生时间线、进入原生全幅、缩回浮层，关闭后焦点回到发起卡片 |
| React 重新渲染和重复挂载 | 两轮使用 Codex 自带的隐藏／显示侧栏。第一轮确认原生 scroll 节点确实被替换，同一任务容器重新投放，任务容器及全局显隐样式各一份。第二轮确认任务容器仍为原实例 |
| 窗口暂时隐藏和恢复 | 通过独立 X11 窗口管理器最小化再恢复，检查真实 `visibilityState` 两态。同一任务容器，样式、入口及观察锚点各一份 |
| 关闭、重开、重载 | 通过原生窗口操作打开第二个窗口，关闭时 `pagehide` 记录容器、样式和入口为零，旧主会话观察锚点已撤销。重新打开另一个真实窗口并重载，再次核实旧代清理、新代各有一份资源及主窗口独立 |

调试中曾在未展开的卡片分组里调用 DOM `click()`，卡片无法获得真实焦点。最终用例先展开分组并核对焦点，再打开会话。另一次用 CDP 绑定接收重载收尾时，旧执行上下文先于回执消失。保留关闭窗口的 CDP 回执，并在同源会话存储记录重载前 `pagehide` 的观测值。

## 独立开发实验

使用新的 Agent 上下文，交给实现者公开类型、基础分区切换用法和诊断的语义。实验要求在分区隐藏时按焦点所在的切换按钮上的 Escape 恢复分区，同步 `aria-pressed`。Agent 只交付[示例实现](../src/sidebar/examples/section-toggle.ts)，依赖公开类型和自己的 DOM 控件。独立实现未涉及 bundle、构建版本、原生选择器或适配器。示例不随生产视图注册。

[浏览器回归](verify-host-mount.mjs)将该示例接到真实适配代码及合成宿主。测试核对点击隐藏、焦点内 Escape 恢复、歧义时暂不挂载、无歧义时复用原节点、重复释放及停止后的按钮事件。该夹具也核对挂载失败后清除节点和样式，而且新一轮 DOM 变化不会触发无限重试。外部开发实验的结论限于分区显隐与资源所有权，原生导航和会话浮层仍属项目内部接入。

## 复验命令

在仓库根执行。真实窗口部分依赖 Fedora 主机的 `bwrap`、Xvfb、Openbox、`xdotool`、D-Bus、Chromium 所需系统库和 Node.js。准备好[两份解包结果](sidebar-layout-builds-20261208.zh.md#重建命令)。

```bash
npm run typecheck
npm run lint
npm run build
node --test scripts/composer-build.test.mjs
node acceptance/verify-host-mount.mjs
node acceptance/check-candidate.mjs
npm --prefix .agents/doc-sync run doc-sync
base="$PWD/state/acceptance/sidebar-layout-20261208"
python3 -B scripts/board-candidate.py build --ref dadf5dcf --version 0.4.83 --output "$base/candidates"
mkdir -p "$base/candidate-0483-linux"
tar -xzf "$base/candidates/0.4.83/session-board-0.4.83-linux-x86_64.tar.gz" \
    -C "$base/candidate-0483-linux"
candidate="$base/candidate-0483-linux/session-board-0.4.83-linux-x86_64"

run_sidebar() {
    local build="$1" suffix="$2" profile
    profile=$(mktemp -d "$base/profile-$suffix.XXXXXX")
    env -i PATH=/usr/bin:/bin bwrap --ro-bind / / --dev /dev --proc /proc \
        --tmpfs /tmp --tmpfs /home --tmpfs /run --unshare-net --unshare-pid --die-with-parent \
        --dir /tmp/test-node --ro-bind "$(realpath "$(command -v node)")" /tmp/test-node/node \
        --ro-bind "$base/$suffix/usr/lib/chatgpt" /tmp/codex-original \
        --ro-bind "$candidate/dist" /tmp/sidebar-runtime \
        --ro-bind "$candidate/release.json" /tmp/sidebar-release.json \
        --ro-bind "$PWD/acceptance/live" /tmp/sidebar-suite \
        --bind "$profile" /tmp/test-home --chdir /tmp/test-home \
        /usr/bin/bash -c 'install -D /tmp/sidebar-release.json /tmp/test-home/runtime/release.json; exec /usr/bin/bash /tmp/sidebar-suite/sidebar/run-native-sidebar.sh "$1"' bash "$build"
}
run_sidebar 26.1201.41126 41126
run_sidebar 26.1123.101703 101703
```

候选构建有 303 项 Node 检查通过、3 项跳过，44 项公开接口和界面检查通过。冻结模型对照、23 项发布门槛单测、两平台归档检查通过。同文档重复 preload 的 27 项夹具断言全部通过。它作为实际窗口关闭和重载的补证。Linux 的额外官方 CDP 重连夹具尝试未通过调试端口归属检查，见本地 `official-reconnect-linux-setsid.log`。两份官方包的副本模式结果均已核对运行时自报 `0.4.83`，副本中的 `dist` 与归档解包结果逐文件一致。

## 架构结论及收敛范围

**共享机制。** 两个试点共用 ASAR 读取、原文及摘要、AST 结构指纹、factory 变体、静态依赖、按能力输出差异和行为重跑清单。本轮沿用同一个解析器和索引格式，增加侧栏及会话的角色标记。入口和 shell 迁移可先报到 `sidebar-entry`，scroll、分区或行归到 `task-sidebar-surface`，标题和 timeline 归到 `conversation-navigation-and-layout`。这样可以缩小复查范围。未知构建仍需新证据。

**独立契约。** 两种能力均可用窄接口表达所有权、输入与失败，并以真实宿主确认。Composer 管理一代原生编辑器、草稿和提交绑定，Sidebar 管理一代窗口的挂载面、保留视图及样式。导航继续传递会话身份，浮层独立负责标题、焦点和几何。编译码插桩和 DOM 放置按各自风险分别实现。

**人工确认。** Composer 按归档摘要和精确启动补丁绑定，Sidebar 按经审阅的渲染入口和窗口结构绑定。两处都保留了各自的版本证据与运行检查，已有共享分析工具，尚无通用的运行时版本登记接口。入口包装、分区 JSX 归属、主 timeline 身份、Router/Fiber 关系和副作用时序仍需人工追踪。缺少足够证据时，索引只提供候选。

**证据范围。** 两个官方 Linux x64 副本证明了本契约和选定交互，独立示例证明了公开接口足以完成一次显隐交互变化。真实登录、SSH 会话、原生分区写入、macOS／Windows 的窗口行为和未来构建均未在本试点验证。`legacy` 保留此前的适配路径，不增加兼容声明。

**后续收敛计划。** 下一轮先复查已有的导航打开请求和当前主会话身份，明确错误、拥有者和可见性后，再判断是否把现有语义接口整理成有复用需求的契约。原生分区写入只在跨账号读回和失败回滚证据齐备后考虑迁移。标题栏、摘要、焦点和滚动留在承担交互的会话浮层内，出现独立消费者或重复适配才重新评估。沿用能力差异和实测回执，待多个消费者确实需要统一登记时再复查版本登记方式。此处记录范围，本阶段到此结束。
