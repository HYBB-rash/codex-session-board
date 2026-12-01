# 源码导航

[English](README.md) | 中文

## 模块职责

| 目录 | 职责 |
| --- | --- |
| [bin](bin) | 安装 CLI 和公开会话看板 CLI。 |
| [installer](installer) | 副本与原地部署、版本选择和恢复。 |
| [runtime](runtime) | Electron 主进程与预加载接入、本地服务和看板数据持久化。 |
| [extensions](extensions/README.zh.md) | 桌面适配器、看板操作、位置、归档和活动状态。已审阅人工保存与阶段接管，归档恢复待审阅。 |
| [compat](compat) | 网页、CLI 和 MCP 的兼容 API 与缓存。 |
| [ui](ui) | 原生侧栏、看板和独立网页入口。 |
| [migration](migration) | 旧看板数据的导入和回退。 |

启动顺序见[架构概览](../docs/architecture.zh.md)。本表也是首轮维护规则索引，未标注的模块待审阅。已审阅项的证据和待验证边界见其链接。
