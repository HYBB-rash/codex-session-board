# 桌面运行时

[English](README.md) | 中文

## 按请求路径查找

主进程在[运行时入口](main.ts)接入 Electron，`createBoardBroker` 将公开操作交给窗口，[预加载入口](preload.ts)连接桌面和看板服务。调整请求号、超时、窗口切换或重连前，读[桌面请求与连接归属](../../docs/subsystems/desktop-requests.zh.md)。调整存储适配器、丢回执重试或恢复时，读[看板记录与恢复](../../docs/subsystems/recovery.zh.md)。

`withTimeout` 清理自己的计时器。底层 Promise 可能在超时后继续执行。增加调用方时须明确资源由谁收回，尤其是尚未交给调用方的连接。[请求实现](requests.ts) · [官方连接](../installer/official/attach.ts) · [迟到握手测试](../installer/official/launch.test.ts)
