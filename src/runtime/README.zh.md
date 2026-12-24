# 桌面运行时

[English](README.md) | 中文

## 按请求路径查找

原生摘要和标签页都能使用右栏。[操作按钮](conversation-actions.ts)固定在[浮窗](../../docs/subsystems/session-board.zh.md#native-overlay-focus)外侧。[看板单独合成](host.ts)可避免首次裁剪时旧画面遮住正文。即使能点到正文，覆盖整个看板的遮罩仍可能拦截[滚轮输入](../../acceptance/verify-host-mount.mjs)。

[控制器](../installer/official/board.ts)按文档转发。[预加载](preload.ts)持有管理服务并读回挂载。[请求](../../docs/subsystems/desktop-requests.zh.md) · [恢复](../../docs/subsystems/recovery.zh.md)

[新建会话](board/navigation.ts)沿用原生编辑、附件、工作树、批准、提交和停止。[发送观察器](board/native-send.ts)触发读回，不重发。[边界检查](../../scripts/check-composer-boundary.mjs) · [断线](../../acceptance/preload-disconnect-fixture.cjs)和[重入](../../acceptance/preload-reentry-fixture.cjs)使用模拟控件，执行效果仍需真机核验。

[窗口观察器](board/window-stop.ts)仅在可信点击后取得同一连接、同一活动轮次的[新增原生回执](window-stop-marker.ts)时，才认定本机用户主动停止。主机独立核对终止事实。[现场边界](../../acceptance/official-window-fedora-20261214.zh.md)

[未读与旁聊提示](window-indicators.ts)随窗口归属失效。旁聊变化只触发重读，提示不授予操作权限。

官方窗口在心跳到期时[自主退役](../ui/entry/official/inject.ts)。

取消同步清除[超时](requests.ts)。调用方回收迟到资源和待交付的[连接](../installer/official/attach.ts)。[回归](../installer/official/launch.test.ts)

[窗口归档](window-archive.ts)复用官方影响判断、确认框与撤销记录。无交互请求遇到确认要求时返回桌面提示。[Work 读回](../../docs/subsystems/session-board.zh.md#cloud-archive-recovery)
