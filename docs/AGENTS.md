# 文档规则

- [架构概览](architecture.zh.md)记录系统职责和运行顺序。`subsystems/` 记录跨模块契约。局部行为在负责模块的 `README.md` 说明，部署指令见[项目 README](../README.md)，发布证据见[验收入口](../acceptance/README.md)。
- 一项事实只设一个权威位置，其他文档链接过去。代码变化时在同一变更中更新受影响的文档；历史验收和实验记录按当时的范围保留。
- 历史验收页引用的 `state/acceptance/` 是本地生成证据。[链接检查](../.agents/doc-sync/verify-md-links.ts)对这些历史引用留有例外，仓库内的链接和锚点仍需有效。
- 新的常驻文档和活跃 Agent Note 维护 `foo.md`、`foo.zh.md` 和 `foo.i18n.yaml`。首个二级标题前放语言切换链接，两份文档保持结构和代码块一致。单一来源的指令和现有历史材料见[配对清单](../.agents/doc-sync/translation-pairing.manifest.json)。
- 确认两种语言内容一致后运行 `npm --prefix .agents/doc-sync run verify-translation-pairing -- --write <配对路径>`。路径相对于仓库根目录。
- 常驻文档按[字数清单](../.agents/doc-sync/doc-budgets.manifest.json)校验。超限时先删去重复说明或移到负责模块，再评估是否需要调高上限。
- 每次写完按[根规则](../AGENTS.md#上下文提交)校验并单独提交。
