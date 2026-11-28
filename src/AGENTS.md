# 源码规则

- 先按[源码导航](README.zh.md)找到负责模块，再从实际入口追踪调用。
- 用领域类型表达操作约束。跨模块改动先核对[架构与契约](../docs/architecture.zh.md)。
- 按改动范围运行 `npm run typecheck`、`npm run lint` 和相关测试。产品行为按[验收规则](../acceptance/AGENTS.md)验证。
