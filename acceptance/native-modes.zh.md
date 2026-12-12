# 官方模式菜单与会话连续性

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
