# 源码导航

[English](README.md) | 中文

## 模块职责

| 目录 | 职责 |
| --- | --- |
| [bin](bin/README.zh.md) | 已审阅 CLI 的实例复用、停止和迁移分派。命令层沿用负责模块的写入约束。 |
| [installer](installer/README.zh.md) | 已审阅副本、RPM 恢复、发行指针与官方窗口握手。macOS 签名和 Windows 端口归属需真机核对。 |
| [runtime](runtime/README.zh.md) | 已审阅窗口转发、连接代次、超时和持久化入口。真实双窗口错投待验，同页重新注入已有重复订阅反例。 |
| [extensions](extensions/README.zh.md) | 已审阅人工保存、阶段接管、记录发布及归档恢复。跨端时序、恢复后丢回执待验。 |
| [compat](compat/README.zh.md) | 已审阅 HTTP、CLI、MCP 的授权、操作清单和离线快照。桌面断线时的现场覆盖见模块验收入口。 |
| [ui](ui/README.zh.md) | 已审阅页面入口、草稿、预览和还焦。跨账号同 ID 保存失败、重连期间原生还焦的组合待验。 |
| [migration](migration/README.zh.md) | 已审阅旧库快照、显式绑定、增量覆盖与回退。每个数据库分别备份。 |

启动顺序见[架构概览](../docs/architecture.zh.md)。首轮已审阅表中七个目录列出的调用链，目录级待审阅项为零。各链接说明局部机制、权威契约、验证依据及尚未落实的保证。具体修改场景与导航修正见[独立走查记录](../acceptance/maintenance-review-20261202.zh.md)。
