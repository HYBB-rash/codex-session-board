# 工作 3 窗口服务与界面生命周期

2026 年 12 月 13 日，从本地 `main` 的 `75c0d0f1` 开始。工作 2 的[本机](local-host-commits.zh.md)、[路由](cross-route-authority.zh.md)和[安装实例](../src/runtime/board/authority/cloud-ledger.test.ts)改动已合入，首轮 272 项定向测试通过。服务归属见[所有权图](../docs/architecture.zh.md#原生界面的生命周期)，发送、回执和退订见[连接契约](../docs/subsystems/desktop-requests.zh.md)。

## 隔离桌面与 App Server

在 Fedora 45、官方 RPM `26.1209.21633-1`、仅回环网络、临时家目录和 Xvfb 中运行。使用真实 Desktop、App Server、文件通知和宿主账本。登录身份与模型回复由夹具提供。[重载用例](live/sidebar/native-runtime.mjs)和[退出重启用例](live/sidebar/native-cold-restart.mjs)从各自的空目录开始。

```bash
npm run build
bash acceptance/live/sidebar/run-native-runtime.sh
bash acceptance/live/sidebar/run-native-runtime.sh --restart
```

- 在基线复现 3V 的文件订阅累积。一个文件在初始及四次重载后分别送达 1、2、3、4、5 个监听 ID，内核描述符始终为 1。`bc84b1a7` 提前退订后短用例通过，宽看板开合 20 轮后重载仍有一个旧 ID。`652c74da` 增加跨文档清理，`af41cd1a` 核对原生客户端。在 `1a1e8aa6` 的产品上复跑，五代各送达一次，四次旧代请求均被拒，当前代均能读取。
- 停止副本后旧进程归零，原客户端不能再请求。独立 App Server 完成一个新轮次、归档另一会话并追加三条更新的历史。重启时每轮只核对一条历史。在首个看板快照请求前，宿主文件已记录轮次 `01a26b93-79f7-7230-8751-692cf9647b4c`，由搁置变为待审阅版本 3。未变搁置保留版本 2 和原备注，归档未重入活动列表，读回及恢复通过。常规冷启动用例仍单独核对首扫时的访问资格。

## 界面与执行连续性

在 `bc0e9efc` 的产品上使用 3V 的隔离副本探针。普通与宽看板各执行 20 轮开合、浮窗和专注，各切换现有侧栏视图 20 轮，另各完整卸载并重挂增强界面 20 轮。每场均重载三次。每个采样点向窗口投递一条无业务作用的通知，在运行中的处理入口各命中一次，停用后为零。

| 状态 | 窗口与文档监听 | 增强 IPC 监听 | 看板服务订阅 | 周期定时器 | 本机连接与文件监听 |
| --- | --- | --- | --- | --- | --- |
| 增强界面全部卸载 | 4 | 5 | 4 | 1 | 各 1 |
| 侧栏，收起看板 | 12 | 6 | 5 | 1 | 各 1 |
| 看板、浮窗、专注 | 17 | 6 | 5 | 3 | 各 1 |
| 停止窗口运行时 | 0 | 0 | 0 | 0 | 各 0 |

计数只覆盖当前 preload 拥有的资源。两场使用原生轮次 `01a26b8e-a021-7d12-a932-35237944bf63` 和 `01a26b8f-94e8-7282-800f-876bf3f00adf`。每场原轮次跨开合和重载连续执行。全部界面卸载期间放行回复，再开启下一轮，服务自动读到待审阅版本 3 和 4。停止后原生旁听也没有收到文件通知，完整退出后副本进程、App Server 和监听端口归零。

后台复核中途仍能采到临时恢复项。3V 的版本和轮次比较改用已核实的启动与完成读回，保留中途采样。此前一场已读到版本 4，探针从没有版本号的恢复项计算下一版而超时。`66fc8223` 前，复核间隙打开浮窗可能被拒，修复后两场 40 轮均无重试。初次核对或核对失败仍限制访问。

## 回归和现场边界

[打包重入](preload-reentry-fixture.cjs)在隔离 Electron 中使用模拟桌面消息，验证完整卸载、原定时器身份、重复调用、替换、迟到结果与半途启动失败。运行入口为 [Electron 夹具](verify-preload-reentry.cjs)，传入空白用户目录。[主机代次](../src/extensions/desktop/connection.test.ts)和[打开时序](../src/extensions/discovery.test.ts)使用受控回执。真实主机故障不能仅由模拟推断。

复现 [4B 的旧首发回调](work-4b-recovery.zh.md#chat-和-work-的恢复边界)。同一账号离线再接入后，旧回调能新建恢复项，已开始读取的旧确认也能改掉卡片显示的标题。[客户端回归](../src/runtime/board/authority/cloud-client-board.test.ts)模拟这两种时序，核对重连后旧首发、旧表单和旧确认失效，新提交仍能生效。记录身份不变。

[三模式](native-modes.zh.md)、[抽屉](native-drawer.zh.md)和[浮窗](native-interactions.zh.md)须在 UI 接入后再验。尤其是旧宽看板下两次 Escape 曾中断 Agent，正常开合结果不能覆盖该键盘路径。真实登录的 Chat、Work、跨设备 SSH、配对的 Remote Control、真实多窗口并发投递、macOS 和 Windows 均未验。目录和离线资格的独立缺口分别见 [4A](session-directory.zh.md) 与 [4B](work-4b-recovery.zh.md)。
