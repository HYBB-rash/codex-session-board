# 文档规则

- [架构概览](architecture.zh.md)和 `subsystems/` 只记代码难以直接表达的设计理由、跨模块所有权、时序与失败边界，以及影响设计判断的外部假设。类型、校验、测试和实现已表达的行为，直接链接权威位置。过时的调查、原型、配置表和实现清单随变更删除。
- 一项事实只设一个权威位置。目标行为统一引用[产品原则](product-principles.zh.md)，实现偏差和历史证据标明各自的适用范围。源码入口见[源码导航](../src/README.zh.md)，安装操作见[项目 README](../README.md)，现场证据见[验收入口](../acceptance/README.md)。
- 常驻设计文档维护 `foo.md`、`foo.zh.md` 和 `foo.i18n.yaml`。首个二级标题前放语言切换链接，两份文档保持结构和代码块一致。确认两种语言内容一致后运行 `npm --prefix .agents/doc-sync run verify-translation-pairing -- --write <配对路径>`，路径相对于仓库根目录。
- 常驻文档按[字数清单](../.agents/doc-sync/doc-budgets.manifest.json)校验。每次写完按[根规则](../AGENTS.md#上下文提交)校验并单独提交。
