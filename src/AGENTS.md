# 源码规则

- 先按[源码导航](README.zh.md)找到负责模块，阅读该目录 README 及其链接的契约，再从实际入口追踪调用。目标行为以[产品原则](../docs/product-principles.zh.md)为准，规则变化时同步权威正文和受影响的入口。
- 用领域类型表达操作约束。跨模块改动先核对[架构与契约](../docs/architecture.zh.md)。
- 修改栏目排序时，从[排序契约](../docs/subsystems/session-board.zh.md#column-sort)定位写入时序和旧库兼容，从[排序类型](extensions/column-sort.ts)核对值域。
- 新增界面、命令或安装提示时遵循[文案维护入口](README.zh.md#维护文案)。用稳定标识验证行为，逐语言验证呈现。核对原生文案前先区分宿主适配、历史协议和增强文案的归属。
- 按改动范围运行 `npm run typecheck`、`npm run lint` 和相关测试。产品行为按[验收规则](../acceptance/AGENTS.md)验证。
