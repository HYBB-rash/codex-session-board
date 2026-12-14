# 源码导航

[English](README.md) | 中文

## 模块职责

| 目录 | 职责 |
| --- | --- |
| [bin](bin/README.zh.md) | 已审阅 CLI 的实例复用、停止和迁移分派。命令层沿用负责模块的写入约束。 |
| [installer](installer/README.zh.md) | 独立入口、原装宿主、连接归属、文档代次与运行时切换。旧安装保全由[独立工具](../recovery/README.zh.md)负责。 |
| [runtime](runtime/README.zh.md) | 窗口转发、连接代次、超时和持久化。隔离 Electron 已验证同文档替换 preload 和重连，真实双窗口错投仍待现场核对。 |
| [extensions](extensions/README.zh.md) | 已审阅人工保存、阶段接管、记录发布及归档恢复。恢复丢回执后重开已有回归；Codex 跨路由时序待现场验证。 |
| [compat](compat/README.zh.md) | 已审阅 HTTP、CLI、MCP 的授权、操作清单和离线快照。桌面断线时的现场覆盖见模块验收入口。 |
| [ui](ui/README.zh.md) | 已审阅页面入口、草稿、预览和还焦。跨账号同 ID 保存失败、重连期间原生还焦的组合待验。 |
| [migration](migration/README.zh.md) | 已审阅旧库快照、显式绑定、增量覆盖与回退。每个数据库分别备份。 |

目标行为见[产品原则](../docs/product-principles.zh.md)，跨模块设计见[架构概览](../docs/architecture.zh.md)。首轮已审阅表中七个目录列出的调用链，目录级待审阅项为零。各链接说明局部机制、权威契约、验证依据及尚未落实的保证。具体修改场景与导航修正见[独立走查记录](../acceptance/maintenance-review-20261202.zh.md)。

跨目录修改可从[列排序的兼容与时序](../docs/subsystems/session-board.zh.md#column-sort)、[账号账本的写入顺序](../docs/subsystems/recovery.zh.md#ledger-writes)、[持久化输入身份](../docs/subsystems/board-edits.zh.md)或[离线身份与绑定](migration/README.zh.md)进入。[源码审查](../acceptance/source-organization-20261202.zh.md)对照了迁移前后的修改路径。
