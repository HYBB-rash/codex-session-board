# 桌面运行时

[English](README.md) | 中文

## 按请求路径查找

[窗口宿主](host.ts)对齐裁剪和阴影边界。[浮窗](../../docs/subsystems/session-board.zh.md#native-overlay-focus)解除侧栏裁切和标题缩进，隐藏窗口导航。Codex 管理内嵌摘要尺寸，看板加宽浮层给弹出摘要留位。

[主进程](main.ts)通过 `createBoardBroker` 转发操作。[预加载入口](preload.ts)连接桌面和看板。[请求与重连](../../docs/subsystems/desktop-requests.zh.md) · [恢复](../../docs/subsystems/recovery.zh.md)

[新建会话](board/navigation.ts)沿用原生编辑、附件、工作树、批准、提交和停止。[发送观察器](board/native-send.ts)触发读回，不重发。[边界检查](../../scripts/check-composer-boundary.mjs) · [断线](../../acceptance/preload-disconnect-fixture.cjs)和[重入](../../acceptance/preload-reentry-fixture.cjs)使用模拟控件，执行效果仍需真机核验。

[窗口观察器](board/window-stop.ts)仅在可信点击后取得同一连接、同一活动轮次的[新增原生回执](window-stop-marker.ts)时，才认定本机用户主动停止。主机独立核对终止事实。[隔离 RPM 验证](../../acceptance/live/composer/run-rpm-composer.sh)

Electron 提供类型，Codex 提供运行时。启动与安装共用[元数据解析](../installer/detect.ts)。macOS 读取当前运行的应用版本。

取消时同步清除[超时定时器](requests.ts)。调用方仍需收回迟到的资源，包括尚未交付的[连接](../installer/official/attach.ts)。[回归](../installer/official/launch.test.ts)
