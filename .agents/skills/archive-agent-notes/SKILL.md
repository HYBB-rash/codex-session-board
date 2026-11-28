---
name: archive-agent-notes
description: 新增、复查或封存项目的 Agent Notes 时，检查替代关系、决策价值和冻结清单。
---

# 审查与封存 Agent Notes

1. 读[笔记规则](../../notes/README.zh.md)，检索同一机制、决策或备选方案。继续有效的笔记保留；部分被替代的互链。可由新记录完整接管的内容先合并，再清理旧记录及入链。
2. 只封存已落地、未来难以再指导工作、仍有历史价值的决策。纯机械改动直接清理。过时提案只在其拒绝理由能防止再犯有实际可能性的错误时保留。
3. 把三件套移到 `archived/<类别>/`，仅在两份 Markdown 的 `Status: implemented` 下一行添加同一天的 `Archived: YYYY-MM-DD`。配对文件中用两行 `basename.md: <SHA-1 Git blob hash>` 和 `basename.zh.md: <SHA-1 Git blob hash>` 记录最终 Markdown 的哈希。
4. 修复指向旧地址的入链。运行 `npm --prefix .agents/doc-sync run verify-archived-agent-notes -- --write` 追加封存哈希，再按[上下文提交规则](../../../AGENTS.md#上下文提交)校验并提交。
