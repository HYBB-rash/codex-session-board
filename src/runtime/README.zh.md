# 桌面运行时

[English](README.md) | 中文

## 按请求路径查找

[窗口宿主](host.ts)共用裁剪和阴影边界。会话浮出时解除原生侧栏裁切和标题缩进，并隐藏窗口导航控件。见[导航与关闭后的焦点](../../docs/subsystems/session-board.zh.md#native-overlay-focus)。

Codex 管理内嵌摘要的宽度和正文留白。看板加宽会话浮层，并给弹出摘要在正文旁留位。

[主进程入口](main.ts)通过 `createBoardBroker` 转发公开操作。[预加载入口](preload.ts)连接桌面和看板服务。参见[请求号、超时、窗口切换和重连](../../docs/subsystems/desktop-requests.zh.md)及[存储、回执丢失与恢复](../../docs/subsystems/recovery.zh.md)。

Electron 提供开发用类型。已安装的 Codex 桌面提供运行时。

运行时启动与安装探测共用[应用元数据解析](../installer/detect.ts)。macOS 启动时读取当前应用的版本。

`withTimeout` 收到所属生命周期的取消信号时同步清除计时器。底层 Promise 可能在超时或取消后继续执行。增加调用方时须明确资源由谁收回，尤其是尚未交给调用方的连接。[请求实现](requests.ts) · [官方连接](../installer/official/attach.ts) · [迟到握手测试](../installer/official/launch.test.ts)
