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
| [i18n](i18n/core.ts) | 离线文案、语言匹配与格式化。[界面生命周期](ui/language.ts)与[命令语言](i18n/command/locale.ts)分别管理输入。 |
| [ui](ui/README.zh.md) | 已审阅页面入口、草稿、预览和还焦。跨账号同 ID 保存失败、重连期间原生还焦的组合待验。 |
| [migration](migration/README.zh.md) | 已审阅旧库快照、显式绑定、增量覆盖与回退。每个数据库分别备份。 |

目标行为见[产品原则](../docs/product-principles.zh.md)，跨模块设计见[架构概览](../docs/architecture.zh.md)。各链接说明局部机制、权威契约、验证依据及尚未落实的保证。具体修改场景与导航修正见[独立走查记录](../acceptance/maintenance-review-20261202.zh.md)。

跨目录修改可从[列排序的兼容与时序](../docs/subsystems/session-board.zh.md#column-sort)、[账号账本的写入顺序](../docs/subsystems/recovery.zh.md#ledger-writes)、[持久化输入身份](../docs/subsystems/board-edits.zh.md)或[离线身份与绑定](migration/README.zh.md)进入。[源码审查](../acceptance/source-organization-20261202.zh.md)对照了迁移前后的修改路径。

## 维护文案

在 [i18n](i18n/common.ts) 的对应功能资源中增加语义键，为每种语言写完整句子，使用相同的命名参数。复数按目标语言的规则提供词形，传入数值 `count`。保持代码和协议中的身份稳定，已知错误通过[诊断映射](i18n/diagnostics.ts)在呈现边界翻译。需要持续显示的通知传入渲染函数，以便切换时重绘且不重复操作。

新增语言时，在[核心定义](i18n/core.ts)登记 BCP 47 标签和语言自称，补齐各模块译文，核对系统启动入口与安装器资源。运行[资源检查](../scripts/check-locales.mjs)、类型检查和[浏览器验收](../acceptance/board-interaction.test.mjs)，核实区域变体、回退、无障碍与布局。Markdown 配对单独跟踪文档变更，独立于运行时资源。
