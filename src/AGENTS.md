# 源码规则

- 先按[源码导航](README.zh.md)找到负责模块，阅读该目录 README 及其链接的契约，再从实际入口追踪调用。规则变化时同步权威正文和受影响的入口。
- 用领域类型表达操作约束。跨模块改动先核对[架构与契约](../docs/architecture.zh.md)。
- 修改栏目排序时，从[排序契约](../docs/subsystems/session-board.zh.md#column-sort)定位值域、写入时序及旧库兼容测试。
- 按改动范围运行 `npm run typecheck`、`npm run lint` 和相关测试。产品行为按[验收规则](../acceptance/AGENTS.md)验证。
