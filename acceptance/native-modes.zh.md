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
