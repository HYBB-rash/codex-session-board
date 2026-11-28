# Agent Notes

[English](README.md) | 中文

## 何时记录

记录能指导后续改动的长期理由、重要备选方案和仍待决定的提案。当前行为以代码及其负责的[文档](../../docs/AGENTS.md)为准。新增前检索已有笔记，查找同一决策及其备选方案。

## 分类和格式

路径使用 `{lifecycle}/{class}/YYYY-MM-DD-topic.md`，日期取首次提出的日期。活跃生命周期为 `proposed`、`implemented` 和 `rejected`。类别为 `feature`、`bug-fix`、`simplification`、`architecture`、`process` 和 `testing`。目录树就是索引。

首行写 `# Agent Note: <标题>`，空一行后写 `Status: proposed`、`Status: implemented` 或 `Status: rejected — <理由>`。再空一行，放语言切换链接，正文以 `## 问题` 开头。提案后续写 `## 提案`、`## 考虑过的方案`、`## 验收标准` 和 `## 风险`。已实现的笔记后续写 `## 决策`、`## 考虑过的方案` 和 `## 后果`。被拒绝的笔记保留原提案正文。中文版译出章节名，保留标题前缀和状态格式。

## 维护

已实现的笔记随代码更新，并保留原决策理由。仅部分被替代时互相链接。替代记录接管旧笔记时，先迁移独有的理由、备选方案、后果和验证缺口，再删除旧笔记并修复入链。判断退役记录的去向时按[归档流程](../skills/archive-agent-notes/SKILL.md)执行。
