# 官方模式菜单与会话连续性

三阶段合入结果见[原生三模式联合验收](native-integration.zh.md)。下文保留各次受验版本的观察。

## 2026 年 12 月 14 日 macOS arm64 补验

Mac Pro 官方 `26.1209.41427` 的签名副本中，旧代码识别为 `legacy`，看板进程已注入而菜单只有两个原生选项。模块仍导出 `lP` 和原生的两种模式值，已没有角色提示 `non_coding`。旧请求路径还出现 `mcp-request` 未实现的错误。`bfe64348` 按原生模式值定位唯一导出，并将经过核实的渲染入口交给窗口连接。仅改导出条件时仍缺少第三个选项，两个条件均需成立。

隔离试验验回 Work、Enhancer、Codex 选择，主页面路由、原生编辑器对象、未发送输入和通知回执保持不变。进入 Enhancer 后显示定制侧栏，退出后隐藏。测试使用回环、临时 HOME、独立资料目录、模拟账号和 Apple 外层沙箱。嵌套 Chromium 沙箱无法启动，隔离试验使用 `--no-sandbox`，不作为日用启动参数。此处仅验证界面，不证明已登录用户可提交、归档或沿用系统授权。实际装载记录见主工作区 `state/acceptance/product-release-20261214/lab/` 下的 `mac-modes.log`、`mac-identity.log` 和 `mode82/mode.log`。

## 三模式产品复验

2026 年 12 月 13 日，`3b74e478` 与 `840b9ebc` 已接入原生模式观察、菜单和侧栏。使用下文两个启动脚本及相同隔离条件，三版各走 12 次选择，六个方向各两次，包含鼠标和键盘。官方模式可操作 Recents，Enhancer 隐藏原生分区，三者均无旧选择器。主区、编辑器节点、未发送内容、路由、服务实例、主会话观察和卡片身份不变。每个文件标记只投递一次，原轮次从执行中到完成，每场一次首发，零次中断。独立入口三版均无增强标记。

| RPM 版本 | 增强窗口会话 | 独立入口会话 |
| --- | --- | --- |
| `26.1209.21633-1` | `01a26ecf-6b2d-7a11-b0b2-5f41a581946a` | `01a26ec9-4eba-7b00-baef-f475705fd9cb` |
| `26.1209.22210-1` | `01a26ecf-6c47-7431-9235-1cae1c17cf01` | `01a26ecb-e983-7fb0-b727-a322d0549197` |
| `26.1209.32027-1` | `01a26ecf-6d18-7852-87b5-4da5751ad722` | `01a26ecb-e981-7d10-a174-685c95e8a626` |

[状态回归](../src/extensions/desktop/product-mode.test.ts)覆盖无变化、拒绝与重复选择。此次实测的官方选项是 ChatGPT Work 和 Codex，执行来源为本机 Codex。以下记录保留接入前的结果。

## 独立入口

2026 年 12 月 13 日，在 Fedora 45 x86_64 上从 `75c0d0f1` 核对原生接入证据。`979c5de0` 到该基线的窗口宿主、菜单守卫和任务侧栏未变。沿用三份官方 RPM 的[文件摘要](../src/installer/official-rpm.ts)与[窗口定位](../src/runtime/sidebar-tasks.ts)。在 `6e44f8a2` 上运行[独立入口测试](live/sidebar/native-modes.mjs)，测试随 `1bb69464` 合入。

| 官方 RPM | 原生会话 ID | 执行中和完成后读回的同一轮次 |
| --- | --- | --- |
| `26.1209.21633-1` | `01a26b79-4f0a-7562-98cb-218aea25f5b2` | `01a26b79-50be-7242-9bed-f7c57aa9bc82` |
| `26.1209.22210-1` | `01a26b79-4fce-75a2-a20a-c488b46d3d48` | `01a26b79-512a-7ec2-9855-43b2166d2754` |
| `26.1209.32027-1` | `01a26b79-5086-7290-a961-65d88e181131` | `01a26b79-523f-7f63-bc90-cb3edbb878d6` |

三个窗口均从 `chatgpt` 启动。鼠标从 ChatGPT Work 切到 Codex，Enter 切回。菜单只有这两项，Recents 可折叠和恢复。未发现增强宿主、增强编辑器绑定或增强 DOM 标记。每次切换都保留主区和输入节点、未发送正文及当前会话，`thread/read` 均读到同一轮仍在执行。放行回复后原轮次完成，每场一次 `turn/start`，零次 `turn/interrupt`。

[启动脚本](live/sidebar/run-stock-modes.sh)使用只读程序、独立家目录、网络命名空间、Xvfb 与 D-Bus。测试为读回窗口显式开启回环调试端口。Desktop 和 App Server 来自真实 RPM，账号配置与回环回复由夹具提供。自动生成标题也会请求模型，输入草稿后停止按钮可能消失，两者都不能替代指定轮次的读回。

```bash
npm run build
bash acceptance/live/sidebar/run-stock-modes.sh
bash acceptance/live/sidebar/run-stock-modes.sh "$RPM_ROOT/usr/lib/chatgpt" 26.1209.32027
```

本项未覆盖登录后 Chat 分支、外部模型、其他平台或增强入口的第三项。安装后桌面文件的无调试参数检查另见[双入口流程](live/composer/run-installed-composer.sh)。

## 安装后的入口

另从 `1bb69464` 的 `dist` 用 `node dist/bin/codex-enhancer.js package 0.8.1 "$OUTPUT" linux-x86_64` 打包。归档 SHA-256 为 `afe4abd13f2670426353351f2e9ffc529d84e724998d2e47819928b816f50917`。在三个各自断网的 Fedora 45 KVM 客体安装上述签名 RPM，分别运行[双入口流程](live/composer/run-installed-composer.sh)的 `ordinary` 场景，使用临时账号与回环模型。

三个客体从安装后的官方桌面文件 `Exec` 启动，均显示原版窗口，执行文件指向官方程序。进程参数没有调试或增强标识，未生成调试端口文件或看板服务回执。完全退出后从增强桌面文件启动，均确认已注入，普通输入只发起一次建会话和一次首轮。结束时 `rpm -V` 均通过。未测试桌面图标点击或同时启动。

## 增强入口的切换前对照

`9e7821eb` 的三版隔离增强副本仍只有两个官方选项。手动选择旧的「原生分区」后，在执行中两次往返切换 Codex 和 ChatGPT Work，主会话、草稿、看板服务实例和单卡身份均保留。每场在切换前、中、后各写入一个独立标记文件，三个文件各触发一次原生通知，同场监听 ID 不变。回复放行后原轮次完成，卡片自动回到待审阅。该对照不覆盖第三项。

`162b800b` 上单独运行[三模式回归](live/sidebar/run-enhanced-modes.sh)，三版均在首次侧栏断言失败，退出码为 1。ChatGPT Work 下仍有 `#sidebar-view`，任务列表可见，Recents 被隐藏。旧入口属于增强侧栏，官方的 Recents 折叠按钮仍须保留。用例随 `08cca7cb` 合入，未把未执行的切换计作通过。

```bash
npm run build
bash acceptance/live/sidebar/run-enhanced-modes.sh
CODEX_ENHANCER_SOURCE="$RPM_ROOT/usr/lib/chatgpt" bash acceptance/live/sidebar/run-enhanced-modes.sh
```

[服务核对](live/sidebar/native-mode-service.mjs)先设置合成账号，再从原生输入框发送。反过来操作时，原生页面与看板均能读到会话 ID，主会话标记仍可能为空。此时不能判定切换前后账号和主机相同。用例沿用[工作 3 的文件通知观测方法](live/sidebar/native-runtime.mjs)，另核对同一窗口的监听 ID、服务实例、轮次和卡片数量。

## UI2 可复用的边界

`262b9388` 上复跑两条入口，三版独立窗口均通过。三版增强窗口仍在首次侧栏检查退出。此时[目录分页反例](session-directory.zh.md#单独复现的漏项)仍有三项失败，尚未接入产品模式。

| 时点 | 可复用的行为 | 仍待三模式实测 |
| --- | --- | --- |
| 侧栏挂载 | [窗口宿主](../src/runtime/host.ts)创建[侧栏挂载面](../src/runtime/sidebar-tasks.ts)。原生滚动节点替换时复用同一任务容器。挂载就绪只表明容器可用。 | 首次选择 Enhancer 仅展示自定义侧栏，抽屉收起。 |
| 离开侧栏 | 原生节点暂时缺失时可摘下容器。宿主停止时才释放自己持有的挂载、分区样式和[主会话观察](../src/runtime/preload.ts)。 | 切回任一官方模式时还原分区，保留当前执行和观察。再次进入时抽屉收起。 |
| 模式变化 | `setNativeSectionsHidden` 只传递分区显隐。菜单打开、容器重挂和显隐回调均不能证明选中了某一模式。 | 当前没有向 UI2 发布三模式切换事件。须在选择生效后核对，取消、被拦截和重复选择不能触发进入或退出。 |

[抽屉用例](live/sidebar/native-drawer.mjs)已复用 `observeModes`。它核对服务实例、进程、主会话观察标记、账号范围、主机、会话、轮次和卡片数量。传给 `check` 的 `Enhancer` 只要求追加一次文件探针，不能证明菜单已经切换。实际菜单与主区读回由[三模式用例](live/sidebar/native-modes.mjs)单独负责。
